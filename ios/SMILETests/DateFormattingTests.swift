import XCTest
@testable import SMILE

final class DateFormattingTests: XCTestCase {

    func testViennaDateTimeAndDateFormattingInCETAndCEST() {
        // Winter (CET = UTC+1): 2026-12-18T13:00:00.000Z == 18.12.2026, 14:00 Vienna
        let winterISO = "2026-12-18T13:00:00.000Z"
        XCTAssertEqual(DateFormatting.formatViennaDateTime(winterISO), "18.12.2026, 14:00")
        XCTAssertEqual(DateFormatting.formatViennaDate(winterISO), "18.12.2026")

        let winterDate = DateFormatting.parseISO(winterISO)
        XCTAssertNotNil(winterDate)
        XCTAssertEqual(DateFormatting.formatViennaDateTime(winterDate!), "18.12.2026, 14:00")

        // Summer (CEST = UTC+2): 2026-06-18T12:30:00.000Z == 18.06.2026, 14:30 Vienna
        let summerISO = "2026-06-18T12:30:00.000Z"
        XCTAssertEqual(DateFormatting.formatViennaDateTime(summerISO), "18.06.2026, 14:30")
        XCTAssertEqual(DateFormatting.formatViennaDate(summerISO), "18.06.2026")

        let summerDate = DateFormatting.parseISO(summerISO)
        XCTAssertNotNil(summerDate)
        XCTAssertEqual(DateFormatting.formatViennaDateTime(summerDate!), "18.06.2026, 14:30")
    }

    func testParseISOAndUTCRoundTrip() {
        let withFractional = "2026-06-18T12:30:45.250Z"
        let parsedFractional = DateFormatting.parseISO(withFractional)
        XCTAssertNotNil(parsedFractional)
        XCTAssertEqual(DateFormatting.toUTCISO(parsedFractional!), withFractional)

        // Plain ISO-8601 without fractional seconds should also parse and round-trip with .000Z
        let plainISO = "2026-12-18T13:00:00Z"
        let parsedPlain = DateFormatting.parseISO(plainISO)
        XCTAssertNotNil(parsedPlain)
        XCTAssertEqual(DateFormatting.toUTCISO(parsedPlain!), "2026-12-18T13:00:00.000Z")
    }

    func testInvalidInputFallbacks() {
        XCTAssertNil(DateFormatting.parseISO(nil))
        XCTAssertNil(DateFormatting.parseISO(""))
        XCTAssertNil(DateFormatting.parseISO("   \n\t  "))
        XCTAssertNil(DateFormatting.parseISO("not-a-timestamp"))

        XCTAssertEqual(DateFormatting.formatViennaDateTime(nil as String?), "—")
        XCTAssertEqual(DateFormatting.formatViennaDateTime(""), "—")
        XCTAssertEqual(DateFormatting.formatViennaDateTime("   "), "—")
        XCTAssertEqual(DateFormatting.formatViennaDateTime("invalid-date"), "—")

        XCTAssertEqual(DateFormatting.formatViennaDate(nil), "—")
        XCTAssertEqual(DateFormatting.formatViennaDate(""), "—")
        XCTAssertEqual(DateFormatting.formatViennaDate("   "), "—")
        XCTAssertEqual(DateFormatting.formatViennaDate("invalid-date"), "—")

        XCTAssertEqual(DateFormatting.formatISO("not-a-valid-timestamp-value"), "not-a-valid-time")
        XCTAssertEqual(DateFormatting.formatISO("short"), "short")
        XCTAssertEqual(DateFormatting.formatISO(""), "")
    }

    func testFormatISOMatchesDeATShortStyle() {
        let iso = "2026-12-18T13:00:00.000Z"
        let plainISO = "2026-12-18T13:00:00Z"
        guard let date = DateFormatting.parseISO(iso) else {
            XCTFail("Expected ISO date to parse")
            return
        }

        let expectedFormatter = DateFormatter()
        expectedFormatter.locale = Locale(identifier: "de_AT")
        expectedFormatter.dateStyle = .short
        expectedFormatter.timeStyle = .short
        let expected = expectedFormatter.string(from: date)

        XCTAssertEqual(DateFormatting.formatISO(iso), expected)
        XCTAssertEqual(DateFormatting.formatISO(plainISO), expected)
    }

    func testFormatTimeReturnsHHmm() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let date = calendar.date(from: DateComponents(year: 2026, month: 3, day: 15, hour: 9, minute: 5))!
        XCTAssertEqual(DateFormatting.formatTime(date), "09:05")

        let afternoon = calendar.date(from: DateComponents(year: 2026, month: 3, day: 15, hour: 16, minute: 42))!
        XCTAssertEqual(DateFormatting.formatTime(afternoon), "16:42")
    }

    func testFormatDateKeyReturnsGregorianYYYYMMDD() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let date = calendar.date(from: DateComponents(year: 2026, month: 1, day: 7, hour: 12, minute: 0))!
        XCTAssertEqual(DateFormatting.formatDateKey(date), "2026-01-07")

        let endOfYear = calendar.date(from: DateComponents(year: 2026, month: 12, day: 31, hour: 23, minute: 59))!
        XCTAssertEqual(DateFormatting.formatDateKey(endOfYear), "2026-12-31")
    }

    func testViennaTimeZoneIdentifier() {
        XCTAssertEqual(DateFormatting.viennaTimeZone.identifier, "Europe/Vienna")
    }

    func testConcurrentAccessSafety() {
        let expectation = expectation(description: "Concurrent formatting completes")
        let group = DispatchGroup()
        let queue = DispatchQueue(label: "DateFormattingTests.concurrent", attributes: .concurrent)
        let sampleISO = "2026-06-18T12:30:00.000Z"
        let sampleDate = DateFormatting.parseISO(sampleISO)!

        for _ in 0..<64 {
            group.enter()
            queue.async {
                XCTAssertEqual(DateFormatting.formatViennaDateTime(sampleISO), "18.06.2026, 14:30")
                XCTAssertEqual(DateFormatting.formatViennaDate(sampleISO), "18.06.2026")
                XCTAssertEqual(DateFormatting.toUTCISO(sampleDate), sampleISO)
                _ = DateFormatting.formatISO(sampleISO)
                _ = DateFormatting.formatTime(sampleDate)
                _ = DateFormatting.formatDateKey(sampleDate)
                group.leave()
            }
        }

        group.notify(queue: .main) {
            expectation.fulfill()
        }
        wait(for: [expectation], timeout: 5.0)
    }
}
