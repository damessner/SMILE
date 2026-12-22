import XCTest
@testable import SMILE

final class StatisticsDrilldownTests: XCTestCase {

    func testEscapeCSVCellAppliesRFC4180QuotingAndFormulaProtection() {
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell(nil), "\"\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell(""), "\"\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell("Anna Müller"), "\"Anna Müller\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell("Anna \"A.\" Muster"), "\"Anna \"\"A.\"\" Muster\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell("=1+1"), "\"'=1+1\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell("+SUM(A1:A2)"), "\"'+SUM(A1:A2)\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell("-1+1"), "\"'-1+1\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell("@CMD"), "\"'@CMD\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell(" =1+1"), "\"' =1+1\"")
        XCTAssertEqual(StatisticsCSVBuilder.escapeCell("\tfoo"), "\"'\tfoo\"")
    }

    func testBuildCSVIncludesUTF8BOMHeaderAndSemicolonDelimiter() {
        let item = StatisticsIncidentItem(
            id: "inc-1",
            source: "card",
            type: "red",
            pupilId: 101,
            pupilName: "Lukas Berger",
            classId: 2,
            className: "2a",
            teacherShort: "MUE",
            tagId: "tag-1",
            tagLabel: "Störung",
            stageTitle: nil,
            status: nil,
            note: "Wiederholte \"Störung\"; Gruppe",
            timestamp: "2026-11-10T09:15:00Z",
            weekday: 2,
            period: 3
        )
        let csv = StatisticsCSVBuilder.buildCSV(items: [item])
        XCTAssertTrue(csv.hasPrefix("\u{FEFF}"))
        let body = String(csv.dropFirst())
        let lines = body.components(separatedBy: "\r\n")
        XCTAssertEqual(lines.count, 2)
        XCTAssertEqual(
            lines[0],
            "\"Datum\";\"Typ\";\"Schüler\";\"Klasse\";\"Lehrkraft\";\"Tag\";\"Notiz\";\"Wochentag\";\"Stunde\""
        )
        XCTAssertTrue(lines[1].contains("\"Rot\""))
        XCTAssertTrue(lines[1].contains("\"Lukas Berger\""))
        XCTAssertTrue(lines[1].contains("\"2a\""))
        XCTAssertTrue(lines[1].contains("\"MUE\""))
        XCTAssertTrue(lines[1].contains("\"Störung\""))
        XCTAssertTrue(lines[1].contains("\"Wiederholte \"\"Störung\"\"; Gruppe\""))
        XCTAssertTrue(lines[1].contains("\"Di\""))
        XCTAssertTrue(lines[1].contains("\"3. Stunde\""))
    }

    func testDecodeTagBreakdownAndIncidentsResponse() throws {
        let statsJSON = """
        {
          "classes": [{ "id": 1, "name": "2a", "grade": 6 }],
          "tagBreakdown": [
            { "tagId": "t1", "label": "Störung", "targetType": "yellow", "isActive": true, "count": 14 }
          ]
        }
        """.data(using: .utf8)!
        let stats = try JSONDecoder().decode(StatisticsResponse.self, from: statsJSON)
        XCTAssertEqual(stats.tagBreakdown?.count, 1)
        XCTAssertEqual(stats.tagBreakdown?.first?.tagId, "t1")
        XCTAssertEqual(stats.tagBreakdown?.first?.count, 14)

        let incidentsJSON = """
        {
          "items": [
            {
              "id": "card-1",
              "source": "card",
              "type": "red",
              "pupilId": 101,
              "pupilName": "Lukas Berger",
              "classId": 1,
              "className": "2a",
              "teacherShort": "MUE",
              "tagId": "t1",
              "tagLabel": "Störung",
              "note": "Unterrichtsstörung",
              "timestamp": "2026-11-10T09:15:00Z",
              "weekday": 2,
              "period": 3
            }
          ],
          "total": 18,
          "limit": 50,
          "offset": 0,
          "hasMore": false
        }
        """.data(using: .utf8)!
        let decoded = try JSONDecoder().decode(StatisticsIncidentsResponse.self, from: incidentsJSON)
        XCTAssertEqual(decoded.total, 18)
        XCTAssertEqual(decoded.items.first?.compositeKey, "card:card-1")
    }

    @MainActor
    func testDemoReviewServiceReturnsTagBreakdownAndFilteredIncidents() {
        let demo = DemoReviewService()
        let stats = demo.getStatistics(classId: "all")
        let tags = stats.tagBreakdown ?? []
        XCTAssertFalse(tags.isEmpty)

        for weekday in 1...5 {
            let res = demo.getStatisticsIncidents(classId: "all", weekday: weekday)
            XCTAssertGreaterThan(res.total, 0, "Expected demo incidents for weekday \(weekday)")
            XCTAssertTrue(res.items.allSatisfy { $0.weekday == weekday })
        }

        if let firstTag = tags.first {
            let byTag = demo.getStatisticsIncidents(classId: "all", tagId: firstTag.tagId)
            XCTAssertGreaterThan(byTag.total, 0)
            XCTAssertTrue(byTag.items.allSatisfy { $0.tagId == firstTag.tagId })
        }

        let searched = demo.getStatisticsIncidents(classId: "all", q: "Noah")
        XCTAssertGreaterThan(searched.total, 0)
    }

    func testTruncationNoticeMentionsCap() {
        let notice = StatisticsCSVBuilder.truncationNotice(totalReported: 2500)
        XCTAssertTrue(notice.contains("begrenzt"))
        XCTAssertTrue(notice.contains("2.000") || notice.contains("2000"))
    }
}
