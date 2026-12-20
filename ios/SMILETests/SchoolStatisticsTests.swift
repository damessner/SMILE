import XCTest
@testable import SMILE

final class SchoolStatisticsTests: XCTestCase {

    func testPupilFilterCooldownMatchesOnlyPupilsWithCooldown() {
        let pupils = [
            PupilCardStat(
                id: 1, fullName: "Lukas Gruber", classId: 1, className: "3a", grade: 7,
                green: 2, yellow: 1, red: 0, timeout: 0, cooldown: 0, total: 3
            ),
            PupilCardStat(
                id: 2, fullName: "Hannah Moser", classId: 1, className: "3a", grade: 7,
                green: 1, yellow: 0, red: 1, timeout: 0, cooldown: 2, total: 4
            ),
            PupilCardStat(
                id: 3, fullName: "Jonas Weber", classId: 2, className: "4b", grade: 8,
                green: 0, yellow: 0, red: 0, timeout: 1, cooldown: 1, total: 2
            ),
        ]

        let cooldownOnly = SchoolStatisticsView.filterPupils(pupils, searchQuery: "", filter: .cooldown)
        XCTAssertEqual(cooldownOnly.map(\.id), [2, 3])

        let cooldownSearch = SchoolStatisticsView.filterPupils(pupils, searchQuery: "4b", filter: .cooldown)
        XCTAssertEqual(cooldownSearch.map(\.id), [3])
    }

    func testStatisticsIncidentsResponseDecoding() throws {
        let json = """
        {
          "items": [
            {
              "id": "inc-1",
              "source": "timeout",
              "type": "cooldown",
              "pupilId": 101,
              "pupilName": "Lukas Gruber",
              "classId": 1,
              "className": "3a",
              "teacherShort": "HUB",
              "tagId": "tag-1",
              "tagLabel": "Kurze Pause",
              "note": "5 Minuten Durchatmen",
              "timestamp": "2026-12-10T09:15:00.000Z",
              "weekday": 4,
              "period": 2,
              "status": "resolved"
            }
          ],
          "total": 12,
          "limit": 50,
          "offset": 0,
          "hasMore": false
        }
        """
        let data = try XCTUnwrap(json.data(using: .utf8))
        let decoded = try JSONDecoder().decode(StatisticsIncidentsResponse.self, from: data)
        XCTAssertEqual(decoded.total, 12)
        XCTAssertFalse(decoded.hasMore)
        XCTAssertEqual(decoded.items.count, 1)
        XCTAssertEqual(decoded.items[0].type, "cooldown")
        XCTAssertEqual(decoded.items[0].stableKey, "timeout:inc-1")
    }

    @MainActor
    func testDemoReviewServiceGetStatisticsIncidentsFiltersByCardTypeAndClass() {
        let demo = DemoReviewService()
        let allIncidents = demo.getStatisticsIncidents(classId: "all", limit: 50, offset: 0)
        XCTAssertGreaterThan(allIncidents.total, 0)

        let greenOnly = demo.getStatisticsIncidents(classId: "all", cardType: "green", limit: 50, offset: 0)
        XCTAssertTrue(greenOnly.items.allSatisfy { $0.type == "green" })
    }
}
