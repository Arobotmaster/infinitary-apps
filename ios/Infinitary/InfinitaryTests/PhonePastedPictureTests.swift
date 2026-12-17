import ImageIO
import SwiftUI
import XCTest
@testable import Infinitary

/// INF-14089: on an iOS 27 simulator, the first paste after it started put a copied picture inside the message box's
/// words, with no photo chip. That paste's item listed only UIKit's own type for an image, `com.apple.uikit.image`, so
/// the field's paste delegate handed it back to the field, which inserted the picture. Such a picture joins the box's
/// photos and the field inserts nothing.
@MainActor final class PhonePastedPictureTests: XCTestCase {
    /// UIKit's paste item for one pasted item, noting the result the field's paste delegate gives it.
    private final class PasteItem: NSObject, UITextPasteItem, @unchecked Sendable {
        let itemProvider: NSItemProvider
        let localObject: Any? = nil
        let defaultAttributes: [NSAttributedString.Key: Any] = [:]
        private let given: XCTestExpectation
        private let lock = NSLock()
        private var noted: String?
        var result: String? { lock.withLock { noted } }

        init(_ provider: NSItemProvider, given: XCTestExpectation) {
            itemProvider = provider
            self.given = given
        }

        private func note(_ result: String) {
            lock.withLock { noted = result }
            given.fulfill()
        }

        func setResult(string: String) { note("words") }
        func setResult(attributedString: NSAttributedString) { note("styled words") }
        func setResult(attachment: NSTextAttachment) { note("attachment") }
        func setNoResult() { note("nothing") }
        func setDefaultResult() { note("the field's own") }
    }

    @MainActor private final class Box { var photos: [PhonePhoto] = [] }

    /// A screenshot the size of an iPhone's, 1,179 by 2,556 pixels, as an app copies one: a UIImage.
    private static let screenshot: UIImage = {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let size = CGSize(width: 1_179, height: 2_556)
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIColor.systemTeal.setFill()
            context.fill(CGRect(x: 0, y: 0, width: size.width, height: 560))
        }
    }()

    /// Pastes one item into a box that takes photos, as the field's Paste hands it to the box's paste delegate.
    private func paste(_ provider: NSItemProvider) async -> (result: String?, pictures: [Data]) {
        let relay = PhonePictureRelay()
        var pictures: [Data] = []
        relay.take = { pictures += $0 }
        relay.enabled = true
        let given = expectation(description: "The paste delegate gives the item a result")
        let item = PasteItem(provider, given: given)
        relay.textPasteConfigurationSupporting(UITextView(), transform: item)
        await fulfillment(of: [given], timeout: 10)
        return (item.result, pictures)
    }

    func testAPictureListedOnlyAsUIKitsImageJoinsTheBox() async throws {
        let uikitImage = "com.apple.uikit.image", screenshot = Self.screenshot
        let provider = NSItemProvider()
        provider.registerDataRepresentation(forTypeIdentifier: uikitImage, visibility: .all) { done in
            screenshot.loadData(withTypeIdentifier: uikitImage, forItemProviderCompletionHandler: done)
        }
        XCTAssertEqual(provider.registeredTypeIdentifiers, [uikitImage], "The item lists only UIKit's own image type")

        let pasted = await paste(provider)
        XCTAssertEqual(pasted.result, "nothing", "The field inserts nothing for the pasted picture")
        XCTAssertEqual(pasted.pictures.count, 1, "The pasted picture goes to the box")
        let bytes = try XCTUnwrap(pasted.pictures.first)
        let source = try XCTUnwrap(CGImageSourceCreateWithData(bytes as CFData, nil))
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        XCTAssertEqual(properties?[kCGImagePropertyPixelWidth] as? Int, 1_179, "The box gets the copied screenshot")
        XCTAssertEqual(properties?[kCGImagePropertyPixelHeight] as? Int, 2_556, "The box gets the copied screenshot")

        let box = Box()
        let words = await addPastedPhotos(pasted.pictures, to: Binding(get: { box.photos }, set: { box.photos = $0 }),
                                          sets: true, failed: "The photo was not added")
        XCTAssertNil(words)
        XCTAssertEqual(box.photos.count, 1, "The pasted picture joins the box's photos")
    }

    /// The paste fix's own rule (INF-10513): copied words paste as words, also when a picture was copied with them.
    func testWordsCopiedWithAPicturePasteAsTheFieldPastesThem() async {
        let provider = NSItemProvider(object: Self.screenshot)
        provider.registerObject("The garden club's home page" as NSString, visibility: .all)

        let pasted = await paste(provider)
        XCTAssertEqual(pasted.result, "the field's own", "The field pastes the words itself")
        XCTAssertEqual(pasted.pictures.count, 0, "Nothing goes to the box's photos")
    }
}
