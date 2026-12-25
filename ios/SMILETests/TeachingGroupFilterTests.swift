import XCTest
@testable import SMILE

final class TeachingGroupFilterTests: XCTestCase {

    private func makePupil(
        id: Int,
        fullName: String,
        assignedTeachers: [String: [Int]]? = nil,
        assignedGroups: [String: String]? = nil
    ) -> PupilWithData {
        PupilWithData(
            id: id,
            classId: 3,
            fullName: fullName,
            isArchived: false,
            evaluations: nil,
            cards: nil,
            greenCardCount: 0,
            yellowCardCount: 0,
            redCardCount: 0,
            rankDemotionSteps: 0,
            finalRank: nil,
            assignedTeachers: assignedTeachers,
            assignedGroups: assignedGroups
        )
    }

    func testPupilWithDataDecodesAssignedTeachersAndGroups() throws {
        let json = """
        {
          "id": 1,
          "classId": 3,
          "fullName": "Lena Gruber",
          "assignedTeachers": { "E": [10, 12] },
          "assignedGroups": { "E": "E-G1" }
        }
        """
        let decoded = try JSONDecoder().decode(PupilWithData.self, from: Data(json.utf8))
        XCTAssertEqual(decoded.assignedTeachers?["E"], [10, 12])
        XCTAssertEqual(decoded.assignedGroups?["E"], "E-G1")

        let legacyJson = """
        {
          "id": 2,
          "classId": 3,
          "fullName": "Jonas Hofer"
        }
        """
        let legacyDecoded = try JSONDecoder().decode(PupilWithData.self, from: Data(legacyJson.utf8))
        XCTAssertNil(legacyDecoded.assignedTeachers)
        XCTAssertNil(legacyDecoded.assignedGroups)
    }

    func testSplitSubjectDetectionAndStrictSubsetFiltering() {
        let roster = [
            makePupil(id: 1, fullName: "Lena Gruber", assignedTeachers: ["E": [10], "M": [10, 20]], assignedGroups: ["E": "E-G1"]),
            makePupil(id: 2, fullName: "Jonas Hofer", assignedTeachers: ["E": [10], "M": [10, 20]], assignedGroups: ["E": "E-G1"]),
            makePupil(id: 3, fullName: "Lukas Moser", assignedTeachers: ["E": [20], "M": [10, 20]], assignedGroups: ["E": "E-G2"]),
            makePupil(id: 4, fullName: "Mia Leitner", assignedTeachers: ["E": [20], "M": [10, 20]], assignedGroups: ["E": "E-G2"])
        ]

        XCTAssertTrue(TeachingGroupFilter.isSubjectSplit(pupils: roster, subjectCode: "E"))
        XCTAssertFalse(TeachingGroupFilter.isSubjectSplit(pupils: roster, subjectCode: "D"))
        XCTAssertFalse(TeachingGroupFilter.isSubjectSplit(pupils: roster, subjectCode: nil))

        let myScope = TeachingGroupFilter.resolveScope(
            pupils: roster,
            subjectCode: "E",
            teacherId: 10,
            mode: .myGroup
        )
        XCTAssertTrue(myScope.isSplit)
        XCTAssertTrue(myScope.canFilter)
        XCTAssertTrue(myScope.isGroupFilterActive)
        XCTAssertEqual(myScope.myGroupCount, 2)
        XCTAssertEqual(myScope.totalCount, 4)
        XCTAssertEqual(myScope.scopedPupils.map(\.id), [1, 2])

        let allScope = TeachingGroupFilter.resolveScope(
            pupils: roster,
            subjectCode: "E",
            teacherId: 10,
            mode: .all
        )
        XCTAssertTrue(allScope.canFilter)
        XCTAssertFalse(allScope.isGroupFilterActive)
        XCTAssertEqual(allScope.scopedPupils.map(\.id), [1, 2, 3, 4])
    }

    func testFallbackToFullClassForZeroAllOrMissingTeacher() {
        let roster = [
            makePupil(id: 1, fullName: "Lena Gruber", assignedTeachers: ["E": [10], "M": [10]], assignedGroups: ["E": "E-G1"]),
            makePupil(id: 2, fullName: "Lukas Moser", assignedTeachers: ["E": [20], "M": [10]], assignedGroups: ["E": "E-G2"])
        ]

        // Substitute teacher (0 assigned pupils)
        let subScope = TeachingGroupFilter.resolveScope(pupils: roster, subjectCode: "E", teacherId: 99, mode: .myGroup)
        XCTAssertTrue(subScope.isSplit)
        XCTAssertFalse(subScope.canFilter)
        XCTAssertFalse(subScope.isGroupFilterActive)
        XCTAssertEqual(subScope.scopedPupils.map(\.id), [1, 2])

        // Teacher assigned to all pupils
        let fullScope = TeachingGroupFilter.resolveScope(pupils: roster, subjectCode: "M", teacherId: 10, mode: .myGroup)
        XCTAssertFalse(fullScope.canFilter)
        XCTAssertEqual(fullScope.scopedPupils.map(\.id), [1, 2])

        // Missing teacherId
        let noTeacherScope = TeachingGroupFilter.resolveScope(pupils: roster, subjectCode: "E", teacherId: nil, mode: .myGroup)
        XCTAssertFalse(noTeacherScope.canFilter)
        XCTAssertEqual(noTeacherScope.scopedPupils.map(\.id), [1, 2])
    }

    func testGroupSearchAndGroupScopedBulkSelectionSkipsAbsentPupils() {
        let roster = [
            makePupil(id: 1, fullName: "Lena Gruber", assignedTeachers: ["E": [10]], assignedGroups: ["E": "E-G1"]),
            makePupil(id: 2, fullName: "Jonas Hofer", assignedTeachers: ["E": [10]], assignedGroups: ["E": "E-G1"]),
            makePupil(id: 3, fullName: "Lukas Moser", assignedTeachers: ["E": [20]], assignedGroups: ["E": "E-G2"])
        ]

        XCTAssertTrue(TeachingGroupFilter.matchesSearch(pupil: roster[0], query: "e-g1", subjectCode: "E"))
        XCTAssertFalse(TeachingGroupFilter.matchesSearch(pupil: roster[0], query: "E-G2", subjectCode: "E"))
        XCTAssertEqual(TeachingGroupFilter.groupLabel(for: roster[2], subjectCode: "E"), "E-G2")

        let scope = TeachingGroupFilter.resolveScope(pupils: roster, subjectCode: "E", teacherId: 10, mode: .myGroup)
        // Pupil 2 (in E-G1) is absent; pupil 3 (in E-G2) is excluded by teaching-group filter.
        let selectedIds = AbsenceEvaluator.selectWholeClassPresentIds(
            filteredPupilIds: scope.scopedPupils.map(\.id),
            activeAbsenceIds: [2],
            maxBulkSelection: 60
        )
        XCTAssertEqual(selectedIds, [1])

        let skipped = AbsenceEvaluator.computeSkippedAbsentIds(
            baseFilteredPupilIds: scope.scopedPupils.map(\.id),
            activeAbsenceIds: [2, 3],
            selectedIds: Set(selectedIds),
            wholeClassSelectionActive: true
        )
        XCTAssertEqual(skipped, [2])
    }
}
