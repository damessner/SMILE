import XCTest
@testable import SMILE

@MainActor
final class LernwerkstattStoreTests: XCTestCase {

    private enum MockError: LocalizedError {
        case historyUnavailable
        case activeUnavailable

        var errorDescription: String? {
            switch self {
            case .historyUnavailable:
                return "Verlauf vorübergehend nicht erreichbar"
            case .activeUnavailable:
                return "Aktive Time-Outs nicht erreichbar"
            }
        }
    }

    @MainActor
    private final class MockLernwerkstattAPI: LernwerkstattAPI {
        private let demo = DemoReviewService()
        var failActive = false
        var failHistory = false
        var returnEmptyHistory = false
        var customHistoryPage: TimeoutHistoryPage?

        private(set) var activeCalls = 0
        private(set) var historyCalls = 0
        private(set) var lastHistoryQuery: String?
        private(set) var lastHistoryFrom: String?
        private(set) var lastHistoryTo: String?

        func getActiveTimeouts() async throws -> [TimeoutIncident] {
            activeCalls += 1
            if failActive {
                throw MockError.activeUnavailable
            }
            return demo.getActiveTimeouts()
        }

        func getTimeoutHistory(
            q: String?,
            from: String?,
            to: String?,
            limit: Int,
            offset: Int,
            includeMeta: Bool
        ) async throws -> TimeoutHistoryPage {
            historyCalls += 1
            lastHistoryQuery = q
            lastHistoryFrom = from
            lastHistoryTo = to
            if failHistory {
                throw MockError.historyUnavailable
            }
            if let customHistoryPage {
                return customHistoryPage
            }
            if returnEmptyHistory {
                return TimeoutHistoryPage(
                    items: [],
                    total: 0,
                    limit: limit,
                    offset: offset,
                    hasMore: false
                )
            }
            return demo.getTimeoutHistoryPage(
                q: q,
                from: from,
                to: to,
                limit: limit,
                offset: offset
            )
        }
    }

    func testInitialHistoryFailureDoesNotCancelActiveTimeoutsAndSetsHistoryErrorState() async {
        let api = MockLernwerkstattAPI()
        api.failHistory = true
        let store = LernwerkstattStore()

        let activeCount = await store.loadData(api: api)

        XCTAssertNotNil(activeCount)
        XCTAssertFalse(store.activeItems.isEmpty)
        XCTAssertNil(store.errorMessage)
        XCTAssertEqual(store.historyErrorMessage, MockError.historyUnavailable.errorDescription)
        XCTAssertTrue(store.historyItems.isEmpty)
        XCTAssertFalse(store.hasLoadedHistory)

        if case .loaded(let items) = store.activeLoadState {
            XCTAssertFalse(items.isEmpty)
        } else {
            XCTFail("Expected activeLoadState to be .loaded, got \(store.activeLoadState)")
        }

        if case .error(let message, let isForbidden) = store.historyLoadState {
            XCTAssertEqual(message, MockError.historyUnavailable.errorDescription)
            XCTAssertFalse(isForbidden)
        } else {
            XCTFail("Expected historyLoadState to be .error, got \(store.historyLoadState)")
        }
    }

    func testHistoryRefreshFailurePreservesLoadedHistoryTotalAndPagination() async {
        let demo = DemoReviewService()
        let baseItems = demo.getTimeoutHistory()
        XCTAssertFalse(baseItems.isEmpty)

        let api = MockLernwerkstattAPI()
        api.customHistoryPage = TimeoutHistoryPage(
            items: baseItems,
            total: baseItems.count + 4,
            limit: 50,
            offset: 0,
            hasMore: true
        )
        let store = LernwerkstattStore()

        await store.loadData(api: api)
        XCTAssertEqual(store.historyItems.count, baseItems.count)
        XCTAssertEqual(store.historyTotal, baseItems.count + 4)
        XCTAssertTrue(store.historyHasMore)
        XCTAssertNil(store.historyErrorMessage)

        // Subsequent refresh fails on history -> loaded items, total, and hasMore must stay intact.
        api.failHistory = true
        await store.loadData(api: api)

        XCTAssertNil(store.errorMessage)
        XCTAssertEqual(store.historyErrorMessage, MockError.historyUnavailable.errorDescription)
        XCTAssertEqual(store.historyItems, baseItems)
        XCTAssertEqual(store.historyTotal, baseItems.count + 4)
        XCTAssertTrue(store.historyHasMore)
        if case .loaded(let items) = store.historyLoadState {
            XCTAssertEqual(items, baseItems)
        } else {
            XCTFail("Expected historyLoadState to stay .loaded during refresh error, got \(store.historyLoadState)")
        }

        // Retry recovers cleanly.
        api.failHistory = false
        await store.reloadHistory(api: api)
        XCTAssertNil(store.historyErrorMessage)
        XCTAssertEqual(store.historyItems, baseItems)
    }

    func testFilteredEmptyHistoryDetectsActiveFiltersAndResetsToDefault() async {
        let api = MockLernwerkstattAPI()
        api.returnEmptyHistory = true
        let store = LernwerkstattStore()

        await store.loadData(api: api)
        XCTAssertFalse(store.hasActiveHistoryFilters)
        XCTAssertEqual(store.historyLoadState, .empty)

        store.historySearchQuery = "Niemand"
        store.historyDatePreset = .days7
        await store.reloadHistory(api: api)

        XCTAssertTrue(store.hasActiveHistoryFilters)
        XCTAssertTrue(store.activeHistoryFilterSummary.contains("Niemand"))
        XCTAssertTrue(store.activeHistoryFilterSummary.contains("7 Tage"))
        XCTAssertEqual(store.historyLoadState, .empty)

        // Reset clears query, restores 48h preset, and reloads history.
        api.returnEmptyHistory = false
        await store.resetHistoryFilters(api: api)

        XCTAssertEqual(store.historySearchQuery, "")
        XCTAssertEqual(store.historyDatePreset, .hours48)
        XCTAssertFalse(store.hasActiveHistoryFilters)
        XCTAssertNil(api.lastHistoryQuery)
        XCTAssertNil(api.lastHistoryFrom)
        if case .loaded(let items) = store.historyLoadState {
            XCTAssertFalse(items.isEmpty)
        } else {
            XCTFail("Expected historyLoadState to be .loaded after reset, got \(store.historyLoadState)")
        }
    }
}
