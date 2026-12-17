import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// INF-14068: once the computer is in reach, a card's browser strip shows what its task's record says, whatever order
/// the first reads answer in. Home draws the strip from the first cards read, while a read of the record is refused until
/// the computer is in reach, so a board that answered before the last read that reach waits on left the line blank until
/// the task next changed. Here the computer holds one such read until the board has answered, as a busy one can; Android's
/// `CardBrowserLineTest` runs every order. Runs against the disposable real-core home, as `PhoneReopenTests` does.
/// It reads the text SwiftUI laid out in the strip, as `PhoneBrowserRowTests` does: the line's size is its room whatever
/// its words (INF-14070), so only the laid-out text shows the words land.
@MainActor final class PhoneBrowserStripTests: XCTestCase {
    @MainActor private final class Drawn {
        var texts: [Text.Layout] = []
        func take(_ found: Text.LayoutKey.Value) -> Color { texts = found.map(\.layout); return .clear }
    }

    private func home(_ command: String, _ body: String? = nil) async throws -> [String: Any] {
        let control = try XCTUnwrap(ProcessInfo.processInfo.environment["PHONE_TEST_HOME"])
        var request = URLRequest(url: try XCTUnwrap(URL(string: control + "/" + command)))
        request.httpMethod = "POST"
        request.httpBody = body.map { Data($0.utf8) }
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(decoding: data, as: UTF8.self))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func until(_ what: String, _ done: () -> Bool) async throws {
        var deadline = PhoneWaitDeadline(30)
        while !done() {
            if deadline.expired() { throw PhoneError.refused("Never saw: \(what)") }
            try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
        }
    }

    func testTheLineShowsWhenTheBoardAnswersBeforeTheLastFirstRead() async throws {
        #if !targetEnvironment(simulator)
        throw PhoneError.refused("This check requires a disposable simulator.")
        #endif
        _ = try await home("remove")
        let invitation = try await home("link")
        let link = try JoinLink(XCTUnwrap(invitation["link"] as? String))
        let phone = try PhoneIdentity.loadOrCreate()
        let transport = PinnedTransport(pin: link.pin, phone: phone, purpose: .pairing)
        let mac = try await transport.pair(link, name: "Browser line test phone")
        transport.close()
        _ = try await home("hold-card-action", #"{"channel":"\#(PhoneContract.feed)"}"#)
        // The held answer goes out even when this check fails, so it holds nothing up for the checks after it.
        addTeardownBlock { @MainActor in _ = try? await self.home("release-card-action") }
        let session = ReadOnlySession(mac: mac, phone: phone)
        session.start()
        // Teardown blocks run last first, so this stop comes after the strip's window has gone: a stop while the strip is
        // still drawn sets off its read again, which throws, and XCTest would name that error over this check's own.
        addTeardownBlock { @MainActor in session.stop() }
        try await until("the board while the feed's answer is held") { session.board?.tasks.contains { $0.id == "phone-fixture" } == true }
        XCTAssertNotEqual(session.contact, "in-reach", "The board came before the last read that reach waits on")

        let attachment = try JSONDecoder().decode(PhoneJSON.self, from: Data(
            #"{"kind":"browser","taskId":"phone-fixture","session":"browser-1","generation":2,"handoff":true}"#.utf8))
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        // Not a `defer`: SwiftUI throws inside itself as the strip goes, and XCTest would name that error over this check's own.
        addTeardownBlock { @MainActor in window.isHidden = true; window.rootViewController = nil }
        let drawn = Drawn()
        window.rootViewController = UIHostingController(rootView: PhoneBrowserStrip(attachment: attachment, session: session, open: {})
            .backgroundPreferenceValue(Text.LayoutKey.self) { drawn.take($0) })
        window.makeKeyAndVisible()
        // The strip lays out its label first, then its line: what the line draws is the glyphs after the label's.
        func words() -> Int { drawn.texts.dropFirst().flatMap { $0 }.flatMap { $0 }.reduce(0) { $0 + $1.count } }
        try await until("the strip on screen") { !drawn.texts.isEmpty }
        XCTAssertEqual(words(), 0, "The line had words before the computer was in reach")

        _ = try await home("release-card-action")
        try await until("the computer in reach") { session.contact == "in-reach" }
        // The home's record of this task holds no browser, so the line says the card's has stopped.
        try await until("the browser line's words") { words() > 0 }
        _ = try await home("remove")
    }
}
