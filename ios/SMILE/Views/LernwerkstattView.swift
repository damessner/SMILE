import SwiftUI

enum HistoryDatePreset: String, CaseIterable, Identifiable {
    case hours48 = "48h"
    case days7 = "7d"
    case days30 = "30d"
    case schoolYear = "school_year"
    case custom = "custom"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .hours48: return "48 Stunden"
        case .days7: return "7 Tage"
        case .days30: return "30 Tage"
        case .schoolYear: return "Schuljahr"
        case .custom: return "Benutzerdefiniert"
        }
    }
}

@MainActor
protocol LernwerkstattAPI: AnyObject {
    func getActiveTimeouts() async throws -> [TimeoutIncident]
    func getTimeoutHistory(
        q: String?,
        from: String?,
        to: String?,
        limit: Int,
        offset: Int,
        includeMeta: Bool
    ) async throws -> TimeoutHistoryPage
}

extension APIClient: LernwerkstattAPI {}

@MainActor
final class LernwerkstattStore: ObservableObject {
    static let historyPageSize = 50

    @Published var activeItems: [TimeoutIncident] = []
    @Published var historyItems: [TimeoutIncident] = []
    @Published var historyTotal = 0
    @Published var historyHasMore = false
    @Published var isLoadingHistory = false
    @Published var isLoadingMoreHistory = false
    @Published var historySearchQuery = ""
    @Published var historyDatePreset: HistoryDatePreset = .hours48
    @Published var customFromDate = Calendar.current.date(byAdding: .day, value: -30, to: Date()) ?? Date()
    @Published var customToDate = Date()
    @Published var showHistory = false
    @Published var isLoading = false
    @Published var errorMessage: String?
    @Published var historyErrorMessage: String?
    @Published var hasLoadedActive = false
    @Published var hasLoadedHistory = false

    var historyDateError: String? {
        guard historyDatePreset == .custom else { return nil }
        let fromIso = formatIsoDate(customFromDate)
        let toIso = formatIsoDate(customToDate)
        return fromIso > toIso ? "Das Startdatum darf nicht nach dem Enddatum liegen." : nil
    }

    var inTransitItems: [TimeoutIncident] {
        activeItems.filter { !$0.isArrived }
    }

    var inRoomItems: [TimeoutIncident] {
        activeItems.filter { $0.isArrived }
    }

    var sortedActiveItems: [TimeoutIncident] {
        inTransitItems + inRoomItems
    }

    var activeLoadState: LoadState<[TimeoutIncident]> {
        resolveCollectionLoadState(
            items: sortedActiveItems,
            isLoading: isLoading,
            hasLoaded: hasLoadedActive,
            errorMessage: errorMessage
        )
    }

    var historyLoadState: LoadState<[TimeoutIncident]> {
        resolveCollectionLoadState(
            items: historyItems,
            isLoading: isLoading || isLoadingHistory,
            hasLoaded: hasLoadedHistory,
            errorMessage: historyErrorMessage
        )
    }

    var hasActiveHistoryFilters: Bool {
        !historySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            historyDatePreset != .hours48
    }

    var activeHistoryFilterSummary: String {
        var parts: [String] = []
        let trimmedQuery = historySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedQuery.isEmpty {
            parts.append("Suche: „\(trimmedQuery)“")
        }
        if historyDatePreset != .hours48 {
            if historyDatePreset == .custom {
                parts.append("Zeitraum: \(formatIsoDate(customFromDate)) – \(formatIsoDate(customToDate))")
            } else {
                parts.append("Zeitraum: \(historyDatePreset.label)")
            }
        }
        return parts.joined(separator: " · ")
    }

    func resolvedHistoryDateBounds(now: Date = Date()) -> (from: String?, to: String?) {
        switch historyDatePreset {
        case .hours48:
            return (nil, nil)
        case .days7:
            let fromDate = Calendar.current.date(byAdding: .day, value: -7, to: now) ?? now
            return (formatIsoDate(fromDate), nil)
        case .days30:
            let fromDate = Calendar.current.date(byAdding: .day, value: -30, to: now) ?? now
            return (formatIsoDate(fromDate), nil)
        case .schoolYear:
            let cal = Calendar.current
            let year = cal.component(.year, from: now)
            let month = cal.component(.month, from: now)
            let startYear = month >= 9 ? year : year - 1
            return ("\(startYear)-09-01", nil)
        case .custom:
            return (formatIsoDate(customFromDate), formatIsoDate(customToDate))
        }
    }

    @discardableResult
    func loadData(api: LernwerkstattAPI) async -> Int? {
        isLoading = true
        errorMessage = nil
        historyErrorMessage = nil
        defer { isLoading = false }

        let bounds = resolvedHistoryDateBounds()
        let query = historySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasDateError = historyDateError != nil

        async let activeOutcome = fetchActiveResult(api: api)
        async let historyOutcome = fetchHistoryResult(
            api: api,
            hasDateError: hasDateError,
            query: query,
            from: bounds.from,
            to: bounds.to
        )

        let (activeResult, historyResult) = await (activeOutcome, historyOutcome)

        var activeCount: Int?
        switch activeResult {
        case .success(let active):
            activeItems = active
            hasLoadedActive = true
            errorMessage = nil
            activeCount = active.count
        case .failure(let error):
            if !(error is CancellationError) {
                errorMessage = error.localizedDescription
            }
        }

        if let historyResult {
            switch historyResult {
            case .success(let page):
                historyItems = page.items
                historyTotal = page.total
                historyHasMore = page.hasMore
                hasLoadedHistory = true
                historyErrorMessage = nil
            case .failure(let error):
                if !(error is CancellationError) {
                    historyErrorMessage = error.localizedDescription
                }
            }
        }

        return activeCount
    }

    func reloadHistory(api: LernwerkstattAPI) async {
        guard historyDateError == nil else { return }
        isLoadingHistory = true
        historyErrorMessage = nil
        defer { isLoadingHistory = false }

        let bounds = resolvedHistoryDateBounds()
        let query = historySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)

        do {
            let page = try await api.getTimeoutHistory(
                q: query.isEmpty ? nil : query,
                from: bounds.from,
                to: bounds.to,
                limit: Self.historyPageSize,
                offset: 0,
                includeMeta: true
            )
            historyItems = page.items
            historyTotal = page.total
            historyHasMore = page.hasMore
            hasLoadedHistory = true
            historyErrorMessage = nil
        } catch is CancellationError {
            return
        } catch {
            historyErrorMessage = error.localizedDescription
        }
    }

    func loadMoreHistory(api: LernwerkstattAPI) async {
        guard !isLoadingMoreHistory, historyHasMore, historyDateError == nil else { return }
        isLoadingMoreHistory = true
        historyErrorMessage = nil
        defer { isLoadingMoreHistory = false }

        let bounds = resolvedHistoryDateBounds()
        let query = historySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)

        do {
            let page = try await api.getTimeoutHistory(
                q: query.isEmpty ? nil : query,
                from: bounds.from,
                to: bounds.to,
                limit: Self.historyPageSize,
                offset: historyItems.count,
                includeMeta: true
            )
            var seen = Set(historyItems.map(\.id))
            var merged = historyItems
            for item in page.items where seen.insert(item.id).inserted {
                merged.append(item)
            }
            historyItems = merged
            historyTotal = page.total
            historyHasMore = page.hasMore
            hasLoadedHistory = true
            historyErrorMessage = nil
        } catch is CancellationError {
            return
        } catch {
            historyErrorMessage = error.localizedDescription
        }
    }

    func resetHistoryFilters(api: LernwerkstattAPI) async {
        historySearchQuery = ""
        historyDatePreset = .hours48
        historyErrorMessage = nil
        await reloadHistory(api: api)
    }

    private func fetchActiveResult(api: LernwerkstattAPI) async -> Result<[TimeoutIncident], Error> {
        do {
            return .success(try await api.getActiveTimeouts())
        } catch {
            return .failure(error)
        }
    }

    private func fetchHistoryResult(
        api: LernwerkstattAPI,
        hasDateError: Bool,
        query: String,
        from: String?,
        to: String?
    ) async -> Result<TimeoutHistoryPage, Error>? {
        if hasDateError {
            return nil
        }
        do {
            let page = try await api.getTimeoutHistory(
                q: query.isEmpty ? nil : query,
                from: from,
                to: to,
                limit: Self.historyPageSize,
                offset: 0,
                includeMeta: true
            )
            return .success(page)
        } catch {
            return .failure(error)
        }
    }

    func formatIsoDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }
}

struct LernwerkstattView: View {
    @EnvironmentObject var api: APIClient
    var isReadOnly: Bool = false
    var refreshTick: Int = 0
    var onActiveCountChanged: (Int) -> Void

    @StateObject private var store = LernwerkstattStore()
    @State private var lastHandledRefreshTick = 0

    @State private var resolvingItem: TimeoutIncident?
    @State private var noShowItem: TimeoutIncident?
    @State private var resolutionNote = ""
    @State private var resolveError: String?
    @State private var actionError: String?

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 10) {
                Picker("Ansicht", selection: $store.showHistory) {
                    Text("Aktiv (\(store.activeItems.count))").tag(false)
                    Text("Verlauf (\(store.historyTotal > 0 ? store.historyTotal : store.historyItems.count))").tag(true)
                }
                .pickerStyle(.segmented)

                if !store.showHistory {
                    HStack(spacing: 8) {
                        Label("Unterwegs: \(store.inTransitItems.count)", systemImage: "figure.walk")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.orange)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(Color.orange.opacity(0.16), in: Capsule())

                        Label("Im Raum: \(store.inRoomItems.count)", systemImage: "checkmark.circle.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.green)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(Color.green.opacity(0.16), in: Capsule())

                        Spacer()
                    }
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            Image(systemName: "magnifyingglass")
                                .foregroundStyle(.secondary)
                            TextField("Schüler*in suchen…", text: $store.historySearchQuery)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .onSubmit {
                                    Task { await reloadHistory() }
                                }
                            if !store.historySearchQuery.isEmpty {
                                Button {
                                    store.historySearchQuery = ""
                                    Task { await reloadHistory() }
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .foregroundStyle(.secondary)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))

                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(HistoryDatePreset.allCases) { preset in
                                    Button {
                                        store.historyDatePreset = preset
                                        Task { await reloadHistory() }
                                    } label: {
                                        Text(preset.label)
                                            .font(.caption.weight(.semibold))
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 6)
                                            .background(
                                                store.historyDatePreset == preset
                                                    ? Color.orange.opacity(0.25)
                                                    : Color.white.opacity(0.08),
                                                in: Capsule()
                                            )
                                            .foregroundStyle(store.historyDatePreset == preset ? .orange : .primary)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                        if store.historyDatePreset == .custom {
                            HStack(spacing: 12) {
                                DatePicker("Von", selection: $store.customFromDate, displayedComponents: .date)
                                    .labelsHidden()
                                    .onChange(of: store.customFromDate) { _, _ in
                                        Task { await reloadHistory() }
                                    }
                                Text("–")
                                    .foregroundStyle(.secondary)
                                DatePicker("Bis", selection: $store.customToDate, displayedComponents: .date)
                                    .labelsHidden()
                                    .onChange(of: store.customToDate) { _, _ in
                                        Task { await reloadHistory() }
                                    }
                                Spacer()
                            }
                        }

                        if let dateError = store.historyDateError {
                            Text(dateError)
                                .font(.caption)
                                .foregroundStyle(.red)
                        }

                        if store.historyTotal > 0 {
                            Text("\(store.historyItems.count) von \(store.historyTotal) Einträgen")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .padding()
            .background(Color(red: 0.05, green: 0.07, blue: 0.12))

            let currentLoadState = store.showHistory ? store.historyLoadState : store.activeLoadState
            let inlineError = store.showHistory ? store.historyErrorMessage : (actionError ?? store.errorMessage)

            if let error = inlineError,
               !currentLoadState.isError || (!store.showHistory && actionError != nil) {
                SmileInlineErrorBanner(
                    message: error,
                    retryLabel: "Erneut",
                    isRetryDisabled: store.showHistory ? (store.isLoading || store.isLoadingHistory) : store.isLoading,
                    onRetry: {
                        actionError = nil
                        Task {
                            if store.showHistory {
                                await reloadHistory()
                            } else {
                                await loadData()
                            }
                        }
                    }
                )
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
            }

            switch currentLoadState {
            case .loading:
                Spacer()
                ProgressView("Lernwerkstatt wird geladen…")
                Spacer()
            case .error(let message, _):
                SmileErrorStateView(
                    title: store.showHistory
                        ? "Verlauf konnte nicht geladen werden"
                        : "Lernwerkstatt konnte nicht geladen werden",
                    message: message,
                    retryLabel: "Erneut versuchen",
                    isRetryDisabled: store.showHistory ? (store.isLoading || store.isLoadingHistory) : store.isLoading,
                    onRetry: {
                        actionError = nil
                        Task {
                            if store.showHistory {
                                await reloadHistory()
                            } else {
                                await loadData()
                            }
                        }
                    },
                    buttonTint: .orange
                )
            case .empty:
                if store.showHistory && store.hasActiveHistoryFilters {
                    let summary = store.activeHistoryFilterSummary
                    let description = summary.isEmpty
                        ? "Für die aktiven Filter wurden keine abgeschlossenen Einträge gefunden."
                        : "Für die aktiven Filter (\(summary)) wurden keine abgeschlossenen Einträge gefunden."
                    SmileEmptyStateView(
                        systemImage: "magnifyingglass",
                        title: "Keine passenden Einträge gefunden",
                        description: description,
                        actionLabel: "Filter zurücksetzen",
                        onAction: {
                            Task { await store.resetHistoryFilters(api: api) }
                        }
                    )
                } else {
                    SmileEmptyStateView(
                        systemImage: store.showHistory ? "clock" : "checkmark.seal.fill",
                        title: store.showHistory
                            ? "Noch keine abgeschlossenen Einträge"
                            : "Lernwerkstatt ist aktuell frei",
                        description: store.showHistory
                            ? "Abgeschlossene Time-Outs und Cool-Downs erscheinen hier."
                            : "Momentan befindet sich kein*e Schüler*in im Time-Out oder Cool-Down."
                    )
                }
            case .loaded(let items):
                List {
                    ForEach(items) { item in
                        incidentRow(item)
                            .listRowBackground(Color(red: 0.06, green: 0.08, blue: 0.13))
                    }
                    if store.showHistory && store.historyHasMore {
                        HStack {
                            Spacer()
                            Button {
                                Task { await loadMoreHistory() }
                            } label: {
                                if store.isLoadingMoreHistory {
                                    ProgressView()
                                } else {
                                    let remaining = max(1, store.historyTotal - store.historyItems.count)
                                    let nextBatch = min(LernwerkstattStore.historyPageSize, remaining)
                                    Text("Mehr laden (\(nextBatch) weitere)")
                                        .font(.subheadline.weight(.semibold))
                                }
                            }
                            .buttonStyle(.bordered)
                            .tint(.orange)
                            .disabled(store.isLoadingMoreHistory || store.historyDateError != nil)
                            Spacer()
                        }
                        .listRowBackground(Color.clear)
                    }
                }
                .listStyle(.insetGrouped)
                .scrollContentBackground(.hidden)
                .background(Color(red: 0.03, green: 0.04, blue: 0.07))
                .refreshable {
                    await loadData()
                }
            }
        }
        .background(Color(red: 0.03, green: 0.04, blue: 0.07))
        .navigationTitle("Lernwerkstatt")
        .navigationBarTitleDisplayMode(.inline)
        .alert(
            "Nicht erschienen?",
            isPresented: Binding(
                get: { noShowItem != nil },
                set: { if !$0 { noShowItem = nil } }
            ),
            presenting: noShowItem
        ) { item in
            Button("Nicht erschienen", role: .destructive) {
                Task {
                    await completeNoShow(item)
                }
            }
            Button("Abbrechen", role: .cancel) {
                noShowItem = nil
            }
        } message: { item in
            Text("\(item.pupil_name ?? "Schüler*in #\(item.pupil_id)") als nicht erschienen markieren? Die sendende Lehrkraft wird benachrichtigt.")
        }
        .sheet(item: $resolvingItem) { item in
            NavigationStack {
                Form {
                    Section("Schüler*in") {
                        LabeledContent("Name", value: item.pupil_name ?? "Schüler*in #\(item.pupil_id)")
                        LabeledContent("Klasse", value: item.class_name ?? "–")
                        LabeledContent("Art", value: item.isCooldown ? "❄️ Cool-Down" : "⏱️ Time-Out")
                    }

                    Section("Rückmeldung aus der Lernwerkstatt (optional)") {
                        TextField("z. B. Arbeitsauftrag ruhig erledigt…", text: $resolutionNote, axis: .vertical)
                            .lineLimit(3...5)
                    }

                    if let resolveError {
                        Section {
                            Text(resolveError)
                                .foregroundStyle(.red)
                                .font(.footnote)
                        }
                    }
                }
                .navigationTitle("Zurück in die Klasse")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Abbrechen") { resolvingItem = nil }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Abschließen") {
                            Task {
                                await completeResolve(item)
                            }
                        }
                        .fontWeight(.bold)
                    }
                }
            }
            .presentationDetents([.medium])
        }
        .task {
            await loadData()
        }
        .task(id: refreshTick) {
            guard refreshTick > lastHandledRefreshTick else { return }
            lastHandledRefreshTick = refreshTick
            await loadData()
        }
    }

    private func incidentRow(_ item: TimeoutIncident) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                HStack(spacing: 6) {
                    Image(systemName: item.isCooldown ? "snowflake" : "clock.fill")
                        .foregroundStyle(item.isCooldown ? .cyan : .orange)
                    Text(item.isCooldown ? "Cool-Down" : "Time-Out")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(item.isCooldown ? .cyan : .orange)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background((item.isCooldown ? Color.cyan : Color.orange).opacity(0.18), in: Capsule())

                if item.status == "active" {
                    Text(item.isArrived ? "Im Raum" : "Unterwegs")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background((item.isArrived ? Color.green : Color.orange).opacity(0.18), in: Capsule())
                        .foregroundStyle(item.isArrived ? .green : .orange)
                } else if item.isNoShow {
                    Text("Nicht erschienen")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Color.red.opacity(0.22), in: Capsule())
                        .foregroundStyle(.red)
                }

                if let clsName = item.class_name {
                    Text("Klasse \(clsName)")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Color.blue.opacity(0.2), in: Capsule())
                        .foregroundStyle(.blue)
                }

                Spacer()

                Text("von \(item.sent_by_short ?? "–")")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Text(item.pupil_name ?? "Schüler*in #\(item.pupil_id)")
                .font(.headline.weight(.bold))
                .foregroundStyle(.white)

            if !item.task_assignment.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.isCooldown ? "Notiz:" : "Arbeitsauftrag:")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Text(item.task_assignment)
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.9))
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white.opacity(0.05), in: RoundedRectangle(cornerRadius: 10))
            }

            HStack(spacing: 8) {
                Text(
                    item.isArrived && item.arrived_at != nil
                        ? "Angekommen: \(formatTimestamp(item.arrived_at!))"
                        : formatTimestamp(item.sent_at)
                )
                .font(.caption2)
                .foregroundStyle(.secondary)

                Spacer()

                if item.status == "active" {
                    if !isReadOnly {
                        if !item.isArrived {
                            Button {
                                Haptics.impact(.medium)
                                Task {
                                    await completeCheckIn(item)
                                }
                            } label: {
                                Label("Angekommen", systemImage: "checkmark.circle.fill")
                                    .font(.caption.weight(.bold))
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(.orange)
                            .controlSize(.small)

                            Button(role: .destructive) {
                                Haptics.impact(.medium)
                                noShowItem = item
                            } label: {
                                Text("Nicht erschienen")
                                    .font(.caption.weight(.bold))
                            }
                            .buttonStyle(.bordered)
                            .tint(.red)
                            .controlSize(.small)
                        } else {
                            Button {
                                Haptics.impact(.medium)
                                resolutionNote = ""
                                resolveError = nil
                                resolvingItem = item
                            } label: {
                                Label("Zurück in die Klasse", systemImage: "checkmark.circle.fill")
                                    .font(.caption.weight(.bold))
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(.green)
                            .controlSize(.small)
                        }
                    }
                } else if let resNote = item.resolution_note, !resNote.isEmpty {
                    Text("Rückmeldung: \(resNote)")
                        .font(.caption2)
                        .foregroundStyle(item.isNoShow ? .red : .green)
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func loadData() async {
        if let activeCount = await store.loadData(api: api) {
            onActiveCountChanged(activeCount)
        }
    }

    private func reloadHistory() async {
        await store.reloadHistory(api: api)
    }

    private func loadMoreHistory() async {
        await store.loadMoreHistory(api: api)
    }

    private func completeCheckIn(_ item: TimeoutIncident) async {
        actionError = nil
        do {
            try await api.checkInTimeout(id: item.id, pupilName: item.pupil_name, className: item.class_name)
            Haptics.notify(.success)
            await loadData()
        } catch {
            Haptics.notify(.error)
            actionError = error.localizedDescription
        }
    }

    private func completeNoShow(_ item: TimeoutIncident) async {
        actionError = nil
        do {
            try await api.markTimeoutNoShow(id: item.id, pupilName: item.pupil_name, className: item.class_name)
            Haptics.notify(.success)
            noShowItem = nil
            await loadData()
        } catch {
            Haptics.notify(.error)
            actionError = error.localizedDescription
        }
    }

    private func completeResolve(_ item: TimeoutIncident) async {
        resolveError = nil
        do {
            try await api.resolveTimeout(id: item.id, resolutionNote: resolutionNote, pupilName: item.pupil_name, className: item.class_name)
            Haptics.notify(.success)
            resolvingItem = nil
            await loadData()
        } catch {
            Haptics.notify(.error)
            // Keep the sheet open and show the reason inside it; the banner behind
            // the sheet is not visible while the modal is up.
            resolveError = error.localizedDescription
        }
    }

    private func formatTimestamp(_ iso: String) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) {
            let out = DateFormatter()
            out.locale = Locale(identifier: "de_AT")
            out.dateStyle = .short
            out.timeStyle = .short
            return out.string(from: date)
        }
        return String(iso.prefix(16))
    }
}
