import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// INF-14070: on an iPhone at its default text size, a card's browser line shows the whole site and who is driving,
/// beside or above its button, as Android's does (`CardPartsPicturesTest`). It reads the text SwiftUI laid out in the
/// strip's shipped layout, at the room a card gives it on each upright iPhone.
@MainActor final class PhoneBrowserRowTests: XCTestCase {
    @MainActor private final class Drawn {
        var texts: [Text.Layout] = []
        func take(_ found: Text.LayoutKey.Value) -> Color { texts = found.map(\.layout); return .clear }
    }

    private func texts(_ row: PhoneBrowserRow, width: CGFloat) async throws -> [Text.Layout] {
        let drawn = Drawn()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ScrollView {
            row.frame(width: width).dynamicTypeSize(.large).backgroundPreferenceValue(Text.LayoutKey.self) { drawn.take($0) }
        })
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        var deadline = PhoneWaitDeadline(30)
        while drawn.texts.isEmpty {
            if deadline.expired() { throw PhoneError.refused("Never saw the strip's words") }
            try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
        }
        return drawn.texts
    }

    func testTheWholeSiteAndWhoIsDrivingShowOnEveryIPhone() async throws {
        let site = "charts.example.org"
        let nobody = try XCTUnwrap(PhoneCardWords.driverWords["nobody"]), waiting = try XCTUnwrap(PhoneCardWords.driverWords["waiting"])
        // A card keeps 64 points of a 375, 393, 402 or 440 point screen for its margins.
        for screen in [375, 393, 402, 440] as [CGFloat] {
            // A merge card's strip has its button; a request to take the page over has none.
            for (words, button) in [(nobody, PhoneMessages.phoneCardOpenBrowser()), (waiting, nil)] as [(String, String?)] {
                let found = try await texts(PhoneBrowserRow(site: site, words: words, button: button, open: {}), width: screen - 64)
                XCTAssertEqual(found.count, button == nil ? 2 : 3, "The label, the line and any button on \(screen) points")
                XCTAssertFalse(found.contains(where: \.isTruncated), "\(words) is cut on \(screen) points")
                let first = try XCTUnwrap(found[1].first)
                XCTAssertGreaterThanOrEqual(first.reduce(0) { $0 + $1.count }, site.count, "The site is broken across lines on \(screen) points")
            }
        }
    }
}
