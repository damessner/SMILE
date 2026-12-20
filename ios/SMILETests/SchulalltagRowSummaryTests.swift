import XCTest
@testable import SMILE

final class SchulalltagRowSummaryTests: XCTestCase {

    private func makeCard(
        id: String,
        pupilId: Int,
        classId: Int = 1,
        cardType: String
    ) -> ClassCardItem {
        ClassCardItem(
            id: id,
            pupil_id: pupilId,
            class_id: classId,
            teacher_id: 1,
            teacher_short: "HUB",
            teacher_name: "M. Huber",
            card_type: cardType,
            tag_id: nil,
            tag_label: nil,
            note: nil,
            created_at: "2026-12-11T08:00:00Z"
        )
    }

    private func makeTimeout(
        id: String,
        pupilId: Int,
        classId: Int = 1,
        kind: String?,
        status: String
    ) -> TimeoutIncident {
        TimeoutIncident(
            id: id,
            pupil_id: pupilId,
            class_id: classId,
            sent_by_teacher_id: 1,
            sent_at: "2026-12-11T09:00:00Z",
            recorded_at: nil,
            retroactive: nil,
            task_assignment: "Aufgabe",
            tag_id: nil,
            tag_label: nil,
            kind: kind,
            status: status,
            arrived_at: nil,
            checked_in_by: nil,
            checked_in_by_short: nil,
            pupil_name: nil,
            class_name: nil,
            sent_by_short: nil,
            sent_by_name: nil,
            resolved_at: nil,
            resolution_note: nil
        )
    }

    func testCountsCardsTimeoutsAndKeepsFirstActiveIncident() {
        let cards = [
            makeCard(id: "c1", pupilId: 101, cardType: "green"),
            makeCard(id: "c2", pupilId: 101, cardType: "green"),
            makeCard(id: "c3", pupilId: 101, cardType: "yellow"),
            makeCard(id: "c4", pupilId: 101, cardType: "red"),
            // Cooldown cards in classCards must not increment green/yellow/red counters.
            makeCard(id: "c5", pupilId: 101, cardType: "cooldown"),
            makeCard(id: "c6", pupilId: 102, cardType: "yellow")
        ]

        let firstActive = makeTimeout(id: "t-active-1", pupilId: 101, kind: "timeout", status: "active")
        let secondActive = makeTimeout(id: "t-active-2", pupilId: 101, kind: "cooldown", status: "active")
        let timeouts = [
            makeTimeout(id: "t-resolved", pupilId: 101, kind: "timeout", status: "resolved"),
            firstActive,
            secondActive,
            makeTimeout(id: "t-noshow", pupilId: 102, kind: "cooldown", status: "no_show")
        ]

        let summaries = buildRowSummaries(cards: cards, timeouts: timeouts)

        let p101 = summaries[101]
        XCTAssertEqual(p101?.greenCount, 2)
        XCTAssertEqual(p101?.yellowCount, 1)
        XCTAssertEqual(p101?.redCount, 1)
        XCTAssertEqual(p101?.timeoutCount, 2)
        XCTAssertEqual(p101?.cooldownCount, 1)
        XCTAssertEqual(p101?.activeIncident, firstActive)

        let p102 = summaries[102]
        XCTAssertEqual(p102?.greenCount, 0)
        XCTAssertEqual(p102?.yellowCount, 1)
        XCTAssertEqual(p102?.redCount, 0)
        XCTAssertEqual(p102?.timeoutCount, 0)
        XCTAssertEqual(p102?.cooldownCount, 1)
        XCTAssertNil(p102?.activeIncident)
    }

    func testEmptyStatesAndMissingPupilFallback() {
        let emptySummaries = buildRowSummaries(cards: [], timeouts: [])
        XCTAssertTrue(emptySummaries.isEmpty)

        let fallback = emptySummaries[999] ?? .empty
        XCTAssertEqual(fallback, PupilRowSummary.empty)
        XCTAssertEqual(fallback.greenCount, 0)
        XCTAssertEqual(fallback.yellowCount, 0)
        XCTAssertEqual(fallback.redCount, 0)
        XCTAssertEqual(fallback.timeoutCount, 0)
        XCTAssertEqual(fallback.cooldownCount, 0)
        XCTAssertNil(fallback.activeIncident)
    }

    func testClassSwitchReplacesSummaryMapAtomically() {
        let classACards = [
            makeCard(id: "ca1", pupilId: 201, classId: 2, cardType: "green"),
            makeCard(id: "ca2", pupilId: 201, classId: 2, cardType: "red")
        ]
        let classATimeouts = [
            makeTimeout(id: "ta1", pupilId: 201, classId: 2, kind: "timeout", status: "active")
        ]

        var rowSummaries = buildRowSummaries(cards: classACards, timeouts: classATimeouts)
        XCTAssertEqual(rowSummaries[201]?.greenCount, 1)
        XCTAssertEqual(rowSummaries[201]?.redCount, 1)
        XCTAssertEqual(rowSummaries[201]?.activeIncident?.id, "ta1")

        let classBCards = [
            makeCard(id: "cb1", pupilId: 101, classId: 1, cardType: "yellow")
        ]
        let classBTimeouts = [
            makeTimeout(id: "tb1", pupilId: 101, classId: 1, kind: "cooldown", status: "active")
        ]

        // Rebuilding on class switch replaces the dictionary completely so prior-class pupils disappear.
        rowSummaries = buildRowSummaries(cards: classBCards, timeouts: classBTimeouts)
        XCTAssertNil(rowSummaries[201])
        XCTAssertEqual(rowSummaries[101]?.yellowCount, 1)
        XCTAssertEqual(rowSummaries[101]?.cooldownCount, 1)
        XCTAssertEqual(rowSummaries[101]?.activeIncident?.id, "tb1")
    }

    func testParityAndTimingBenchmarkOn30Pupils500Cards200Timeouts() {
        let pupilIds = Array(1...30)
        let cardTypes = ["green", "yellow", "red", "cooldown"]
        let cards = (0..<500).map { idx in
            makeCard(
                id: "card-\(idx)",
                pupilId: pupilIds[idx % pupilIds.count],
                cardType: cardTypes[idx % cardTypes.count]
            )
        }
        let statuses = ["resolved", "active", "no_show", "active"]
        let kinds: [String?] = ["timeout", "cooldown", nil]
        let timeouts = (0..<200).map { idx in
            makeTimeout(
                id: "timeout-\(idx)",
                pupilId: pupilIds[idx % pupilIds.count],
                kind: kinds[idx % kinds.count],
                status: statuses[idx % statuses.count]
            )
        }

        // Assert exact parity between legacy per-row scans and pre-indexed lookup.
        let summaries = buildRowSummaries(cards: cards, timeouts: timeouts)
        for pupilId in pupilIds {
            let expected = PupilRowSummary(
                greenCount: cards.filter { $0.pupil_id == pupilId && $0.card_type == "green" }.count,
                yellowCount: cards.filter { $0.pupil_id == pupilId && $0.card_type == "yellow" }.count,
                redCount: cards.filter { $0.pupil_id == pupilId && $0.card_type == "red" }.count,
                timeoutCount: timeouts.filter { $0.pupil_id == pupilId && !$0.isCooldown }.count,
                cooldownCount: timeouts.filter { $0.pupil_id == pupilId && $0.isCooldown }.count,
                activeIncident: timeouts.first { $0.pupil_id == pupilId && $0.status == "active" }
            )
            XCTAssertEqual(summaries[pupilId] ?? .empty, expected)
        }

        let renderPasses = 100
        var legacyChecksum = 0
        let legacyStart = DispatchTime.now().uptimeNanoseconds
        for _ in 0..<renderPasses {
            for pupilId in pupilIds {
                let g = cards.filter { $0.pupil_id == pupilId && $0.card_type == "green" }.count
                let y = cards.filter { $0.pupil_id == pupilId && $0.card_type == "yellow" }.count
                let r = cards.filter { $0.pupil_id == pupilId && $0.card_type == "red" }.count
                let t = timeouts.filter { $0.pupil_id == pupilId && !$0.isCooldown }.count
                let cd = timeouts.filter { $0.pupil_id == pupilId && $0.isCooldown }.count
                let active = timeouts.first { $0.pupil_id == pupilId && $0.status == "active" }
                legacyChecksum += g + y + r + t + cd + (active != nil ? 1 : 0)
            }
        }
        let legacyElapsed = DispatchTime.now().uptimeNanoseconds - legacyStart

        var indexedChecksum = 0
        let indexedStart = DispatchTime.now().uptimeNanoseconds
        let preIndexed = buildRowSummaries(cards: cards, timeouts: timeouts)
        for _ in 0..<renderPasses {
            for pupilId in pupilIds {
                let s = preIndexed[pupilId] ?? .empty
                indexedChecksum += s.greenCount + s.yellowCount + s.redCount + s.timeoutCount + s.cooldownCount + (s.activeIncident != nil ? 1 : 0)
            }
        }
        let indexedElapsed = DispatchTime.now().uptimeNanoseconds - indexedStart

        XCTAssertEqual(legacyChecksum, indexedChecksum)
        XCTAssertLessThan(
            indexedElapsed,
            legacyElapsed,
            "Expected pre-indexed render passes (\(indexedElapsed)ns) to be faster than linear scans (\(legacyElapsed)ns)"
        )
    }
}
