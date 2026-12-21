import XCTest
@testable import SMILE

@MainActor
final class OfflineSessionCacheTests: XCTestCase {

    private var tempDir: URL!
    private var fixedNow: Date!

    override func setUpWithError() throws {
        try super.setUpWithError()
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("smile-offline-cache-tests-\(UUID().uuidString)", isDirectory: true)
        fixedNow = Date(timeIntervalSince1970: 1_735_689_600) // 2025-01-01T00:00:00Z
    }

    override func tearDownWithError() throws {
        if let tempDir, FileManager.default.fileExists(atPath: tempDir.path) {
            try? FileManager.default.removeItem(at: tempDir)
        }
        try super.tearDownWithError()
    }

    private func makeUser(id: String = "user-1", username: String = "teacher1") -> User {
        User(
            id: id,
            username: username,
            role: "teacher",
            teacherId: 7,
            teacher: TeacherInfo(id: 7, shortName: "MES", fullName: "Daniel Messner"),
            mustChangePassword: false,
            viewAs: nil,
            actUsername: nil,
            schoolWideBehaviour: false
        )
    }

    private func makeClass(id: Int, name: String) -> SchoolClass {
        SchoolClass(
            id: id,
            name: name,
            grade: 3,
            headTeacher1: nil,
            headTeacher2: nil,
            canAccessRaster: true,
            canRate: true,
            isKv: true,
            mySubjects: nil
        )
    }

    private func makePupil(id: Int, classId: Int, fullName: String) -> PupilWithData {
        PupilWithData(
            id: id,
            classId: classId,
            fullName: fullName,
            isArchived: false,
            evaluations: nil,
            cards: nil,
            greenCardCount: 0,
            yellowCardCount: 0,
            redCardCount: 0,
            rankDemotionSteps: 0,
            finalRank: nil
        )
    }

    private func makePupilsResponse(pupils: [PupilWithData]) -> ClassPupilsResponse {
        ClassPupilsResponse(
            pupils: pupils,
            canAccessRaster: true,
            canRate: true,
            isKv: true,
            mySubjects: nil,
            submissionDeadline: nil,
            isLockedByConference: false
        )
    }

    func testCheckSessionHydratesCachedUserOnNetworkErrorWhenCookieExists() async {
        let cache = LocalSessionCache(rootDirectory: tempDir, nowProvider: { self.fixedNow })
        let serverURL = "https://smile.ms-telfs.tsn.at"
        let user = makeUser()
        cache.saveSession(user: user, serverURL: serverURL, now: fixedNow)

        let coordinator = SessionCacheCoordinator(
            cache: cache,
            hasPersistedSessionCookie: { _ in true }
        )

        let outcome = await coordinator.checkSession(serverURL: serverURL) {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }

        XCTAssertEqual(outcome, .offlineHydrated(user: user, cachedAt: fixedNow))
    }

    func testCheckSessionDoesNotHydrateWhenNoPersistedCookieExists() async {
        let cache = LocalSessionCache(rootDirectory: tempDir, nowProvider: { self.fixedNow })
        let serverURL = "https://smile.ms-telfs.tsn.at"
        cache.saveSession(user: makeUser(), serverURL: serverURL, now: fixedNow)

        let coordinator = SessionCacheCoordinator(
            cache: cache,
            hasPersistedSessionCookie: { _ in false }
        )

        let outcome = await coordinator.checkSession(serverURL: serverURL) {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }

        XCTAssertEqual(outcome, .unchanged)
    }

    func testCheckSessionDoesNotHydrateForDifferentServerURL() async {
        let cache = LocalSessionCache(rootDirectory: tempDir, nowProvider: { self.fixedNow })
        cache.saveSession(user: makeUser(), serverURL: "https://school-a.example.at", now: fixedNow)

        let coordinator = SessionCacheCoordinator(
            cache: cache,
            hasPersistedSessionCookie: { _ in true }
        )

        let outcome = await coordinator.checkSession(serverURL: "https://school-b.example.at") {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }

        XCTAssertEqual(outcome, .unchanged)
    }

    func testCheckSessionClearsCacheOnUnauthorized() async {
        let cache = LocalSessionCache(rootDirectory: tempDir, nowProvider: { self.fixedNow })
        let serverURL = "https://smile.ms-telfs.tsn.at"
        let user = makeUser()
        cache.saveSession(user: user, serverURL: serverURL, now: fixedNow)
        cache.saveClasses([makeClass(id: 10, name: "3a")], serverURL: serverURL, userId: user.id, now: fixedNow)

        let coordinator = SessionCacheCoordinator(
            cache: cache,
            hasPersistedSessionCookie: { _ in true }
        )

        let outcome = await coordinator.checkSession(serverURL: serverURL) {
            throw APIError.unauthorized
        }

        XCTAssertEqual(outcome, .unauthorized)
        XCTAssertNil(cache.loadSession(serverURL: serverURL))
        XCTAssertNil(cache.loadClasses(serverURL: serverURL, userId: user.id))
    }

    func testReadSnapshotsFallbackOnNetworkErrorAndIsolateByUserAndServer() async throws {
        let cache = LocalSessionCache(rootDirectory: tempDir, nowProvider: { self.fixedNow })
        let serverURL = "https://smile.ms-telfs.tsn.at"
        let userA = makeUser(id: "user-a", username: "teacherA")
        let userB = makeUser(id: "user-b", username: "teacherB")

        let classesA = [makeClass(id: 1, name: "1a"), makeClass(id: 2, name: "2b")]
        let pupils1 = makePupilsResponse(pupils: [makePupil(id: 101, classId: 1, fullName: "Anna Beispiel")])
        let tags = [BehaviorTag(id: "tag-1", targetType: "green", label: "Hilfsbereit", isActive: true, sortOrder: 1)]

        let coordinator = SessionCacheCoordinator(
            cache: cache,
            hasPersistedSessionCookie: { _ in true }
        )

        // Online fetch populates cache
        let liveClasses = try await coordinator.getClasses(serverURL: serverURL, userId: userA.id) {
            classesA
        }
        XCTAssertFalse(liveClasses.fromCache)
        XCTAssertEqual(liveClasses.data, classesA)

        let livePupils = try await coordinator.getClassPupils(classId: 1, serverURL: serverURL, userId: userA.id) {
            pupils1
        }
        XCTAssertFalse(livePupils.fromCache)
        XCTAssertEqual(livePupils.data.pupils.count, 1)

        let liveTags = try await coordinator.getBehaviorTags(targetType: nil, serverURL: serverURL, userId: userA.id) {
            tags
        }
        XCTAssertFalse(liveTags.fromCache)
        XCTAssertEqual(liveTags.data, tags)

        // Offline fallback returns cached snapshots with timestamp
        let cachedClasses = try await coordinator.getClasses(serverURL: serverURL, userId: userA.id) {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }
        XCTAssertTrue(cachedClasses.fromCache)
        XCTAssertEqual(cachedClasses.data, classesA)
        XCTAssertEqual(cachedClasses.cachedAt, fixedNow)

        let cachedPupils = try await coordinator.getClassPupils(classId: 1, serverURL: serverURL, userId: userA.id) {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }
        XCTAssertTrue(cachedPupils.fromCache)
        XCTAssertEqual(cachedPupils.data.pupils.map(\.id), [101])
        XCTAssertEqual(cachedPupils.cachedAt, fixedNow)

        let cachedTags = try await coordinator.getBehaviorTags(targetType: nil, serverURL: serverURL, userId: userA.id) {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }
        XCTAssertTrue(cachedTags.fromCache)
        XCTAssertEqual(cachedTags.data, tags)

        // Uncached class throws networkError offline
        do {
            _ = try await coordinator.getClassPupils(classId: 2, serverURL: serverURL, userId: userA.id) {
                throw APIError.networkError(URLError(.notConnectedToInternet))
            }
            XCTFail("Expected networkError for uncached class")
        } catch let error as APIError {
            if case .networkError = error {
                // expected
            } else {
                XCTFail("Unexpected APIError: \(error)")
            }
        }

        // User isolation: userB cannot read userA's cached classes or pupils
        XCTAssertNil(cache.loadClasses(serverURL: serverURL, userId: userB.id))
        XCTAssertNil(cache.loadClassPupils(classId: 1, serverURL: serverURL, userId: userB.id))
        XCTAssertEqual(cache.cachedClassIds(serverURL: serverURL, userId: userA.id), [1])
        XCTAssertEqual(cache.lastCachedClassId(serverURL: serverURL, userId: userA.id), 1)

        // Clear all removes everything
        coordinator.clearAll()
        XCTAssertTrue(cache.cachedClassIds(serverURL: serverURL, userId: userA.id).isEmpty)
        XCTAssertNil(cache.lastCachedClassId(serverURL: serverURL, userId: userA.id))
    }

    func testSchulalltagClassStateClearsImmediatelyOnClassSwitch() {
        var state = SchulalltagClassState(
            pupils: [makePupil(id: 101, classId: 1, fullName: "Anna Beispiel")],
            classCards: [],
            classTimeouts: [],
            rowSummaries: [101: PupilRowSummary(greenCount: 2)],
            classAbsences: [],
            absencesStatus: .loaded,
            isOfflineClassUnavailable: true
        )

        state.clearForClassSwitch(nextClassId: 2)

        XCTAssertTrue(state.pupils.isEmpty)
        XCTAssertTrue(state.classCards.isEmpty)
        XCTAssertTrue(state.classTimeouts.isEmpty)
        XCTAssertTrue(state.rowSummaries.isEmpty)
        XCTAssertTrue(state.classAbsences.isEmpty)
        XCTAssertEqual(state.absencesStatus, .loading)
        XCTAssertFalse(state.isOfflineClassUnavailable)
    }

    @MainActor
    private final class OfflineMockSchulalltagAPI: SchulalltagAPI {
        let classes: [SchoolClass]
        let cachedPupilsByClass: [Int: ClassPupilsResponse]
        let preferredCachedClassId: Int?

        init(
            classes: [SchoolClass],
            cachedPupilsByClass: [Int: ClassPupilsResponse],
            preferredCachedClassId: Int?
        ) {
            self.classes = classes
            self.cachedPupilsByClass = cachedPupilsByClass
            self.preferredCachedClassId = preferredCachedClassId
        }

        func getClasses() async throws -> [SchoolClass] { classes }

        func getCurrentTimetable(day: Int?, period: Int?) async throws -> TimetableResponse {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }

        func getActiveTimeouts() async throws -> [TimeoutIncident] {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }

        func getBehaviorTags(targetType: String?) async throws -> [BehaviorTag] { [] }

        func getClassPupils(classId: Int) async throws -> ClassPupilsResponse {
            guard let response = cachedPupilsByClass[classId] else {
                throw APIError.networkError(URLError(.notConnectedToInternet))
            }
            return response
        }

        func getClassCards(classId: Int) async throws -> [ClassCardItem] {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }

        func getClassTimeouts(classId: Int) async throws -> [TimeoutIncident] {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }

        func getWebUntisAbsences(date: String, classId: Int?) async throws -> WebUntisAbsencesResponse {
            throw APIError.networkError(URLError(.notConnectedToInternet))
        }

        func lastCachedClassId() -> Int? { preferredCachedClassId }
    }

    func testSchulalltagLoaderRendersCachedClassOfflineAndPrefersLastCachedClass() async throws {
        let api = OfflineMockSchulalltagAPI(
            classes: [makeClass(id: 1, name: "1a"), makeClass(id: 2, name: "2b")],
            cachedPupilsByClass: [
                2: makePupilsResponse(pupils: [makePupil(id: 201, classId: 2, fullName: "Lukas Muster")])
            ],
            preferredCachedClassId: 2
        )

        let wave1 = try await SchulalltagLoader.loadWave1(api: api, currentSelectedClassId: nil)
        XCTAssertEqual(wave1.nextSelectedClassId, 2)

        let details = try await SchulalltagLoader.loadClassDetails(api: api, classId: 2, includeActiveTimeouts: false)
        XCTAssertEqual(details.pupils.map(\.id), [201])
        XCTAssertTrue(details.cards.isEmpty)
        XCTAssertTrue(details.timeouts.isEmpty)
        XCTAssertEqual(details.absencesStatus, .unavailable)
    }
}
