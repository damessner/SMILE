import Foundation

/// Shared load-state representation distinguishing initial loading, loaded data,
/// empty data, and failed loads without falling back to false empty states.
enum LoadState<T> {
    case loading
    case loaded(T)
    case empty
    case error(message: String, isForbidden: Bool = false)

    var isError: Bool {
        if case .error = self {
            return true
        }
        return false
    }
}

extension LoadState: Equatable where T: Equatable {}

/// Resolves a collection's `LoadState` from loading/error/loaded flags:
/// - Non-empty items always stay `.loaded` so transient refresh errors
///   never wipe already-visible data.
/// - An active error with no items resolves to `.error`, never `.empty`.
/// - Before the first load completes (or while loading with no items), resolves to `.loading`.
func resolveCollectionLoadState<T>(
    items: [T],
    isLoading: Bool,
    hasLoaded: Bool,
    errorMessage: String?,
    isForbidden: Bool = false
) -> LoadState<[T]> {
    if !items.isEmpty {
        return .loaded(items)
    }
    if isLoading {
        return .loading
    }
    if let errorMessage {
        return .error(message: errorMessage, isForbidden: isForbidden)
    }
    if !hasLoaded {
        return .loading
    }
    return .empty
}
