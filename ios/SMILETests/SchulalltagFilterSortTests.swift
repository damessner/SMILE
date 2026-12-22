import XCTest
@testable import SMILE

final class SchulalltagFilterSortTests: XCTestCase {

    private func makePupil(
        id: Int,
        fullName: String,
        finalRank: String? = nil,
        rankDemotionSteps: Int? = nil
    ) -> PupilWithData {
        PupilWithData(
            id: id,
            classId: 1,
            fullName: fullName,
            isArchived: false,
            evaluations: nil,
            cards: nil,
            greenCardCount: nil,
            yellowCardCount: nil,
            redCardCount: nil,
            rankDemotionSteps: rankDemotionSteps,
            finalRank: finalRank
        )
    }

    private func makeActiveIncident(id: String, pupilId: Int) -> TimeoutIncident {
        TimeoutIncident(
            id: id,
            pupil_id: pupilId,
            class_id: 1,
            sent_by_teacher_id: 1,
            sent_at: "2026-12-11T09:00:00Z",
            recorded_at: nil,
            retroactive: nil,
            task_assignment: "Aufgabe",
            tag_id: nil,
            tag_label: nil,
            kind: "timeout",
            status: "active",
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

    func testAllSevenSortModesAndGermanTieBreaking() {
        let anna = makePupil(id: 1, fullName: "Anna Bauer", finalRank: "Geselle")
        let aerger = makePupil(id: 2, fullName: "Ärger Clara", finalRank: "Meister")
        let berta = makePupil(id: 3, fullName: "Berta Gruber", finalRank: "Meister", rankDemotionSteps: 1) // effective Geselle
        let oemer = makePupil(id: 4, fullName: "Ömer Kaya", finalRank: "Lehrling")
        let peter = makePupil(id: 5, fullName: "Peter Moser", finalRank: nil) // Ausstehend

        let pupils = [peter, berta, oemer, aerger, anna]
        let summaries: [Int: PupilRowSummary] = [
            1: PupilRowSummary(greenCount: 4, yellowCount: 0, redCount: 0, timeoutCount: 0),
            2: PupilRowSummary(greenCount: 1, yellowCount: 2, redCount: 0, timeoutCount: 0),
            3: PupilRowSummary(greenCount: 1, yellowCount: 1, redCount: 2, timeoutCount: 0),
            4: PupilRowSummary(greenCount: 0, yellowCount: 1, redCount: 1, timeoutCount: 2, activeIncident: makeActiveIncident(id: "t4", pupilId: 4)),
            5: PupilRowSummary(greenCount: 4, yellowCount: 0, redCount: 0, timeoutCount: 1),
        ]

        // 1. Name (A-Z) with German umlaut sorting: Anna < Ärger < Berta < Ömer < Peter
        let byName = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .all,
            sortMode: .name
        )
        XCTAssertEqual(byName.map(\.id), [1, 2, 3, 4, 5])

        // 2. Rank (Meister > Geselle > Lehrling > Ausstehend), tie-break by German name
        let byRank = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .all,
            sortMode: .rank
        )
        XCTAssertEqual(byRank.map(\.id), [2, 1, 3, 4, 5])

        // 3. Green cards descending (4: Anna, Peter; 1: Ärger, Berta; 0: Ömer)
        let byGreen = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .all,
            sortMode: .green
        )
        XCTAssertEqual(byGreen.map(\.id), [1, 5, 2, 3, 4])

        // 4. Yellow cards descending (2: Ärger; 1: Berta, Ömer; 0: Anna, Peter)
        let byYellow = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .all,
            sortMode: .yellow
        )
        XCTAssertEqual(byYellow.map(\.id), [2, 3, 4, 1, 5])

        // 5. Red cards descending (2: Berta; 1: Ömer; 0: Anna, Ärger, Peter)
        let byRed = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .all,
            sortMode: .red
        )
        XCTAssertEqual(byRed.map(\.id), [3, 4, 1, 2, 5])

        // 6. Time-outs descending (2: Ömer; 1: Peter; 0: Anna, Ärger, Berta)
        let byTimeout = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .all,
            sortMode: .timeout
        )
        XCTAssertEqual(byTimeout.map(\.id), [4, 5, 1, 2, 3])

        // 7. Incidents = yellow + red + timeout (4: Ömer, 3: Berta, 2: Ärger, 1: Peter, 0: Anna)
        let byIncidents = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .all,
            sortMode: .incidents
        )
        XCTAssertEqual(byIncidents.map(\.id), [4, 3, 2, 5, 1])
    }

    func testFlaggedAndLernwerkstattPredicatesAndCounts() {
        let pClean = makePupil(id: 1, fullName: "Clean", finalRank: "Meister")
        let pYellow = makePupil(id: 2, fullName: "Yellow", finalRank: "Geselle")
        let pRed = makePupil(id: 3, fullName: "Red", finalRank: "Lehrling")
        let pActiveLw = makePupil(id: 4, fullName: "Active LW", finalRank: "Meister")
        let pResolvedTimeout = makePupil(id: 5, fullName: "Resolved Timeout", finalRank: nil)

        let pupils = [pClean, pYellow, pRed, pActiveLw, pResolvedTimeout]
        let summaries: [Int: PupilRowSummary] = [
            1: PupilRowSummary(greenCount: 3),
            2: PupilRowSummary(yellowCount: 1),
            3: PupilRowSummary(redCount: 1),
            4: PupilRowSummary(timeoutCount: 1, activeIncident: makeActiveIncident(id: "t4", pupilId: 4)),
            5: PupilRowSummary(timeoutCount: 2, activeIncident: nil),
        ]

        XCTAssertFalse(isPupilFlagged(summary: summaries[1]!))
        XCTAssertTrue(isPupilFlagged(summary: summaries[2]!))
        XCTAssertTrue(isPupilFlagged(summary: summaries[3]!))
        XCTAssertTrue(isPupilFlagged(summary: summaries[4]!))
        XCTAssertFalse(isPupilFlagged(summary: summaries[5]!))

        XCTAssertFalse(isPupilInLernwerkstatt(summary: summaries[2]!))
        XCTAssertTrue(isPupilInLernwerkstatt(summary: summaries[4]!))
        XCTAssertFalse(isPupilInLernwerkstatt(summary: summaries[5]!))

        let counts = computePupilFilterCounts(pupils: pupils, rowSummaries: summaries, subjectCode: nil)
        XCTAssertEqual(counts.all, 5)
        XCTAssertEqual(counts.flagged, 3)
        XCTAssertEqual(counts.lernwerkstatt, 1)
        XCTAssertEqual(counts.meister, 2)
        XCTAssertEqual(counts.geselle, 1)
        XCTAssertEqual(counts.lehrling, 1)

        let flaggedList = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .flagged,
            sortMode: .name
        )
        XCTAssertEqual(flaggedList.map(\.id), [4, 3, 2])

        let lwList = filterAndSortPupils(
            pupils: pupils,
            rowSummaries: summaries,
            subjectCode: nil,
            searchQuery: "",
            filter: .lernwerkstatt,
            sortMode: .name
        )
        XCTAssertEqual(lwList.map(\.id), [4])
    }

    func testSortModeStorageFallbackAndCount() {
        XCTAssertEqual(PupilSortMode.allCases.count, 7)
        XCTAssertEqual(PupilSortMode(storageValue: "incidents"), .incidents)
        XCTAssertEqual(PupilSortMode(storageValue: "unknown_value"), .name)
    }
}
