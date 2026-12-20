package at.ac.mstelfs.smile.ui

/**
 * Shared load-state representation distinguishing initial loading, loaded data,
 * empty data, and failed loads without falling back to false empty states.
 */
sealed interface LoadState<out T> {
    data object Loading : LoadState<Nothing>
    data class Loaded<T>(val data: T) : LoadState<T>
    data object Empty : LoadState<Nothing>
    data class Error(
        val message: String,
        val isForbidden: Boolean = false,
    ) : LoadState<Nothing>
}

/**
 * Resolves a collection's [LoadState] from loading/error/loaded flags:
 * - Non-empty items always stay [LoadState.Loaded] so transient refresh errors
 *   never wipe already-visible data.
 * - An active error with no items resolves to [LoadState.Error], never [LoadState.Empty].
 * - Before the first load completes (or while loading with no items), resolves to [LoadState.Loading].
 */
fun <T> resolveCollectionLoadState(
    items: List<T>,
    isLoading: Boolean,
    hasLoaded: Boolean,
    errorMessage: String?,
    isForbidden: Boolean = false,
): LoadState<List<T>> = when {
    items.isNotEmpty() -> LoadState.Loaded(items)
    isLoading -> LoadState.Loading
    errorMessage != null -> LoadState.Error(message = errorMessage, isForbidden = isForbidden)
    !hasLoaded -> LoadState.Loading
    else -> LoadState.Empty
}
