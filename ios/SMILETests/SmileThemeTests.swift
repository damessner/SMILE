import XCTest
import SwiftUI
@testable import SMILE

final class SmileThemeTests: XCTestCase {

    func testFromStorageValueDefaultsToSystem() {
        XCTAssertEqual(SmileThemeMode.fromStorageValue(nil), .system)
        XCTAssertEqual(SmileThemeMode.fromStorageValue(""), .system)
        XCTAssertEqual(SmileThemeMode.fromStorageValue("unknown"), .system)
        XCTAssertEqual(SmileThemeMode.fromStorageValue("DARK"), .system)
    }

    func testFromStorageValueRoundTripsAllModes() {
        for mode in SmileThemeMode.allCases {
            XCTAssertEqual(SmileThemeMode.fromStorageValue(mode.rawValue), mode)
        }
    }

    func testColorSchemeMapping() {
        XCTAssertNil(SmileThemeMode.system.colorScheme)
        XCTAssertEqual(SmileThemeMode.light.colorScheme, .light)
        XCTAssertEqual(SmileThemeMode.dark.colorScheme, .dark)
    }

    func testLabelsMatchGermanCopy() {
        XCTAssertEqual(SmileThemeMode.system.label, "System")
        XCTAssertEqual(SmileThemeMode.light.label, "Hell")
        XCTAssertEqual(SmileThemeMode.dark.label, "Dunkel")
    }

    func testQuickToggleSwitchesToOppositeExplicitMode() {
        XCTAssertEqual(SmileThemeMode.quickToggle(from: .dark), .light)
        XCTAssertEqual(SmileThemeMode.quickToggle(from: .light), .dark)
    }
}
