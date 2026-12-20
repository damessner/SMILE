import SwiftUI

enum EscalationDateHelper {
    static let viennaTimeZone: TimeZone = TimeZone(identifier: "Europe/Vienna") ?? .current
    private static let deATLocale = Locale(identifier: "de_AT")

    static func parseISO(_ raw: String?) -> Date? {
        guard let raw, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        let withFrac = ISO8601DateFormatter()
        withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let parsed = withFrac.date(from: raw) {
            return parsed
        }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: raw)
    }

    static func toUTCISO(_ date: Date) -> String {
        let fmt = ISO8601DateFormatter()
        fmt.timeZone = TimeZone(secondsFromGMT: 0)
        fmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fmt.string(from: date)
    }

    static func formatViennaDateTime(_ raw: String?) -> String {
        guard let date = parseISO(raw) else { return "—" }
        return formatViennaDateTime(date)
    }

    static func formatViennaDateTime(_ date: Date) -> String {
        let fmt = DateFormatter()
        fmt.locale = deATLocale
        fmt.timeZone = viennaTimeZone
        fmt.dateFormat = "dd.MM.yyyy, HH:mm"
        return fmt.string(from: date)
    }

    static func formatViennaDate(_ raw: String?) -> String {
        guard let date = parseISO(raw) else { return "—" }
        let fmt = DateFormatter()
        fmt.locale = deATLocale
        fmt.timeZone = viennaTimeZone
        fmt.dateFormat = "dd.MM.yyyy"
        return fmt.string(from: date)
    }
}

enum EscalationSheetTab: String, CaseIterable {
    case open
    case inProgress
    case completed
}

struct EscalationDraft: Equatable {
    var contactChannel: EscalationContactChannel?
    var contactAttempts: Int
    var contactAttemptsModified: Bool
    var scheduledDate: Date?
    var notes: String
    var reopenReason: String
}

@MainActor
protocol EscalationsAPI: AnyObject {
    func getTimeoutEscalations() async throws -> TimeoutEscalationsResponse
    @discardableResult
    func updateTimeoutEscalation(_ payload: UpdateTimeoutEscalationRequest) async throws -> EscalationMutationResponse
}

extension APIClient: EscalationsAPI {}

@MainActor
final class EscalationsStore: ObservableObject {
    @Published var pendingEscalations: [TimeoutEscalationItem] = []
    @Published var handledEscalations: [TimeoutEscalationItem] = []
    @Published var totalPendingCount: Int = 0
    @Published var activeTab: EscalationSheetTab = .open
    @Published var expandedKeys: Set<String> = []
    @Published var drafts: [String: EscalationDraft] = [:]
    @Published var isLoading = false
    @Published var hasLoaded = false
    @Published var errorMessage: String?
    @Published var isForbidden = false

    var openItems: [TimeoutEscalationItem] {
        pendingEscalations.filter { $0.resolvedStatus == .open }
    }

    var inProgressItems: [TimeoutEscalationItem] {
        pendingEscalations.filter {
            $0.resolvedStatus == .contactPending || $0.resolvedStatus == .scheduled
        }
    }

    var currentItems: [TimeoutEscalationItem] {
        switch activeTab {
        case .open: return openItems
        case .inProgress: return inProgressItems
        case .completed: return handledEscalations
        }
    }

    var currentLoadState: LoadState<[TimeoutEscalationItem]> {
        resolveCollectionLoadState(
            items: currentItems,
            isLoading: isLoading,
            hasLoaded: hasLoaded,
            errorMessage: errorMessage,
            isForbidden: isForbidden
        )
    }

    func draftFor(_ item: TimeoutEscalationItem) -> EscalationDraft {
        if let existing = drafts[item.stableKey] {
            return existing
        }
        return EscalationDraft(
            contactChannel: item.resolvedContactChannel,
            contactAttempts: item.resolvedAttempts,
            contactAttemptsModified: false,
            scheduledDate: EscalationDateHelper.parseISO(item.scheduledFor),
            notes: item.notes ?? "",
            reopenReason: ""
        )
    }

    func updateDraft(for item: TimeoutEscalationItem, _ mutate: (inout EscalationDraft) -> Void) {
        var copy = draftFor(item)
        mutate(&copy)
        drafts[item.stableKey] = copy
    }

    func toggleExpanded(_ item: TimeoutEscalationItem) {
        let key = item.stableKey
        if expandedKeys.contains(key) {
            expandedKeys.remove(key)
        } else {
            expandedKeys.insert(key)
        }
    }

    @discardableResult
    func loadData(api: EscalationsAPI, resetDraftsForKeys: Set<String> = []) async -> Int? {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        do {
            let response = try await api.getTimeoutEscalations()
            pendingEscalations = response.pendingEscalations
            handledEscalations = response.handledEscalations
            totalPendingCount = response.totalPendingCount

            let allItems = response.pendingEscalations + response.handledEscalations
            for item in allItems {
                let key = item.stableKey
                if drafts[key] == nil || resetDraftsForKeys.contains(key) {
                    drafts[key] = EscalationDraft(
                        contactChannel: item.resolvedContactChannel,
                        contactAttempts: item.resolvedAttempts,
                        contactAttemptsModified: false,
                        scheduledDate: EscalationDateHelper.parseISO(item.scheduledFor),
                        notes: item.notes ?? "",
                        reopenReason: ""
                    )
                }
            }

            if !hasLoaded && expandedKeys.isEmpty {
                if let firstOpen = openItems.first {
                    expandedKeys.insert(firstOpen.stableKey)
                }
                if let firstInProgress = inProgressItems.first {
                    expandedKeys.insert(firstInProgress.stableKey)
                }
            }
            hasLoaded = true
            isForbidden = false
            return response.totalPendingCount
        } catch let apiError as APIError {
            if case .serverError(let status, let msg, _) = apiError, status == 403 {
                errorMessage = msg
                isForbidden = true
            } else {
                errorMessage = apiError.errorDescription ?? "Die Time-Out-Eskalationen konnten nicht geladen werden."
            }
            return nil
        } catch is CancellationError {
            return nil
        } catch {
            errorMessage = "Die Time-Out-Eskalationen konnten nicht geladen werden. Bitte versuchen Sie es erneut."
            return nil
        }
    }
}

private enum LifecycleStepState {
    case done
    case active
    case idle
}

struct EscalationsSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let isReadOnly: Bool
    let readOnlyUsername: String?
    var onPendingCountChanged: (Int) -> Void
    var onForbidden: () -> Void

    @StateObject private var store = EscalationsStore()
    @State private var expandedHistoryKeys: Set<String> = []
    @State private var editingCompletedKey: String?
    @State private var reopeningCompletedKey: String?
    @State private var submittingKey: String?

    @State private var datePickerItem: TimeoutEscalationItem?
    @State private var tempPickedDate: Date = Date().addingTimeInterval(86400)

    // Colors aligned with approved Stitch dark bottom-sheet palette
    private let sheetSurface = Color(red: 0.08, green: 0.13, blue: 0.19)        // #152031
    private let cardSurface = Color(red: 0.12, green: 0.16, blue: 0.24)         // #1F2A3C
    private let inputSurface = Color(red: 0.07, green: 0.11, blue: 0.18)        // #111C2D
    private let outlineColor = Color(red: 0.26, green: 0.28, blue: 0.33)        // #424754
    private let primaryAccent = Color(red: 0.30, green: 0.56, blue: 1.00)       // #4D8EFF
    private let primarySoft = Color(red: 0.68, green: 0.78, blue: 1.00)         // #ADC6FF
    private let onPrimary = Color(red: 0.00, green: 0.16, blue: 0.36)           // #00285D
    private let emeraldAccent = Color(red: 0.00, green: 0.65, blue: 0.45)       // #00A572
    private let onEmerald = Color(red: 0.00, green: 0.19, blue: 0.12)           // #00311F
    private let emeraldSoft = Color(red: 0.31, green: 0.87, blue: 0.64)         // #4EDEA3
    private let errorContainer = Color(red: 0.58, green: 0.00, blue: 0.04)      // #93000A
    private let onErrorContainer = Color(red: 1.00, green: 0.85, blue: 0.84)    // #FFDAD6
    private let onSurface = Color(red: 0.85, green: 0.89, blue: 0.98)           // #D8E3FB
    private let mutedText = Color(red: 0.76, green: 0.78, blue: 0.84)           // #C2C6D6

    private var openItems: [TimeoutEscalationItem] {
        store.openItems
    }

    private var inProgressItems: [TimeoutEscalationItem] {
        store.inProgressItems
    }

    private var currentItems: [TimeoutEscalationItem] {
        store.currentItems
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if isReadOnly {
                    HStack(spacing: 8) {
                        Image(systemName: "eye.fill")
                            .foregroundStyle(.orange)
                        Text("Ansicht als \(readOnlyUsername ?? "anderes Konto") — schreibgeschützt. Änderungen sind deaktiviert.")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.white)
                        Spacer()
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(Color.orange.opacity(0.22))
                }

                segmentedControl
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 10)

                let loadState = store.currentLoadState

                if let errorMessage = store.errorMessage, !loadState.isError {
                    SmileInlineErrorBanner(
                        message: errorMessage,
                        retryLabel: "Erneut versuchen",
                        isRetryDisabled: store.isLoading,
                        onRetry: {
                            Task { await loadData() }
                        },
                        containerColor: errorContainer.opacity(0.9),
                        borderColor: Color.red.opacity(0.45),
                        contentColor: onErrorContainer,
                        actionColor: .white
                    )
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                }

                switch loadState {
                case .loading:
                    Spacer()
                    ProgressView("Lade Time-Out-Eskalationen…")
                        .tint(primaryAccent)
                        .foregroundStyle(mutedText)
                    Spacer()
                case .error(let message, let isForbidden):
                    SmileErrorStateView(
                        title: isForbidden
                            ? "Zugriff verweigert"
                            : "Mahnungen konnten nicht geladen werden",
                        message: message,
                        retryLabel: "Erneut versuchen",
                        isRetryDisabled: store.isLoading,
                        onRetry: {
                            Task { await loadData() }
                        },
                        iconColor: onErrorContainer,
                        titleColor: onSurface,
                        messageColor: mutedText,
                        buttonTint: primaryAccent
                    )
                case .empty:
                    SmileEmptyStateView(
                        systemImage: "checkmark.circle.fill",
                        title: emptyTitle,
                        description: emptyDescription,
                        iconColor: emeraldAccent,
                        titleColor: onSurface,
                        descriptionColor: mutedText
                    )
                case .loaded(let items):
                    ScrollView {
                        LazyVStack(spacing: 14) {
                            ForEach(items, id: \.stableKey) { item in
                                if store.activeTab == .completed {
                                    completedCard(item)
                                } else {
                                    activeCard(item)
                                }
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 4)
                        .padding(.bottom, 28)
                    }
                    .refreshable {
                        await loadData()
                    }
                }
            }
            .background(sheetSurface.ignoresSafeArea())
            .navigationTitle("Mahnungen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                        .foregroundStyle(primarySoft)
                }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .task {
            await loadData()
        }
        .sheet(
            isPresented: Binding(
                get: { datePickerItem != nil },
                set: { if !$0 { datePickerItem = nil } }
            )
        ) {
            if let item = datePickerItem {
                viennaDatePickerSheet(for: item)
            }
        }
    }

    // MARK: - Segmented Control

    private var segmentedControl: some View {
        HStack(spacing: 4) {
            segmentButton(.open, label: "Offen (\(openItems.count))")
            segmentButton(.inProgress, label: "In Bearbeitung (\(inProgressItems.count))")
            segmentButton(.completed, label: "Erledigt (\(store.handledEscalations.count))")
        }
        .padding(4)
        .background(inputSurface, in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(outlineColor, lineWidth: 1)
        )
    }

    private func segmentButton(_ tab: EscalationSheetTab, label: String) -> some View {
        let selected = store.activeTab == tab
        return Button {
            store.activeTab = tab
        } label: {
            Text(label)
                .font(.caption2.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .foregroundStyle(selected ? onPrimary : mutedText)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
                .padding(.horizontal, 4)
                .background(selected ? primaryAccent : Color.clear, in: RoundedRectangle(cornerRadius: 7))
        }
        .buttonStyle(.plain)
    }

    // MARK: - Empty State Copy

    private var emptyTitle: String {
        switch store.activeTab {
        case .open: return "Keine offenen Time-Out-Eskalationen"
        case .inProgress: return "Keine Eskalationen in Bearbeitung"
        case .completed: return "Noch keine erledigten Vereinbarungen"
        }
    }

    private var emptyDescription: String {
        switch store.activeTab {
        case .open: return "Alle Schüler*innen mit mindestens 3 Time-Outs wurden bereits bearbeitet."
        case .inProgress: return "Speichern Sie einen Elternkontakt oder Nachholtermin unter „Offen“."
        case .completed: return "Abgeschlossene Elternvereinbarungen erscheinen hier."
        }
    }

    // MARK: - Active Card (Offen & In Bearbeitung)

    private func activeCard(_ item: TimeoutEscalationItem) -> some View {
        let key = item.stableKey
        let isExpanded = store.expandedKeys.contains(key)
        let isSubmitting = submittingKey == key
        let draft = draftFor(item)

        return VStack(alignment: .leading, spacing: 14) {
            // Header
            HStack(alignment: .top, spacing: 8) {
                Text("\(item.pupilName) · Klasse \(item.className)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(onSurface)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text("\(item.milestoneCount). Time-Out erreicht")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(onErrorContainer)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(errorContainer, in: Capsule())
            }

            if !isExpanded {
                // Collapsed state matching Stitch mockup
                HStack(spacing: 12) {
                    compactLifecycleIndicator(for: item)
                    Button {
                        toggleExpanded(item)
                    } label: {
                        Text("Bearbeiten")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(primarySoft)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(outlineColor, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                }
            } else {
                labeledLifecycleStepper(for: item)

                // Reopen banner
                if let reopenedAt = item.reopenedAt, !reopenedAt.isEmpty {
                    HStack(spacing: 8) {
                        Image(systemName: "arrow.uturn.backward.circle.fill")
                            .foregroundStyle(primarySoft)
                        Text(reopenInfoText(item, reopenedAt: reopenedAt))
                            .font(.caption2)
                            .foregroundStyle(primarySoft)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(primaryAccent.opacity(0.14), in: RoundedRectangle(cornerRadius: 8))
                }

                // Timeout History
                timeoutHistorySection(for: item)

                // Contact Channel & Attempt Counter
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("KONTAKTKANAL")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(mutedText)
                        Spacer()
                        HStack(spacing: 8) {
                            Button {
                                updateDraft(for: item) { d in
                                    d.contactAttempts = max(0, d.contactAttempts - 1)
                                    d.contactAttemptsModified = true
                                }
                            } label: {
                                Image(systemName: "minus.circle")
                                    .foregroundStyle(mutedText)
                            }
                            .buttonStyle(.plain)
                            .disabled(isReadOnly || isSubmitting || draft.contactAttempts <= 0)

                            Text(draft.contactAttempts == 1 ? "1 Versuch" : "\(draft.contactAttempts) Versuche")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(onSurface)

                            Button {
                                updateDraft(for: item) { d in
                                    d.contactAttempts = min(100, d.contactAttempts + 1)
                                    d.contactAttemptsModified = true
                                }
                            } label: {
                                Image(systemName: "plus.circle")
                                    .foregroundStyle(primarySoft)
                            }
                            .buttonStyle(.plain)
                            .disabled(isReadOnly || isSubmitting || draft.contactAttempts >= 100)
                        }
                    }

                    channelChipRow(for: item, selectedChannel: draft.contactChannel, disabled: isReadOnly || isSubmitting)

                    Text(
                        item.parentContactedAt != nil
                            ? "Letzter Elternkontakt: \(EscalationDateHelper.formatViennaDateTime(item.parentContactedAt))"
                            : "Noch kein Elternkontakt protokolliert"
                    )
                    .font(.caption2)
                    .foregroundStyle(mutedText)
                }

                // Follow-up Date Row (Vienna timezone)
                followUpDateRow(for: item, date: draft.scheduledDate, disabled: isReadOnly || isSubmitting)

                // Notes input (max 2000 chars)
                VStack(alignment: .trailing, spacing: 4) {
                    TextField(
                        "Notizen zum Elterngespräch…",
                        text: Binding(
                            get: { draftFor(item).notes },
                            set: { newVal in
                                updateDraft(for: item) { d in
                                    d.notes = String(newVal.prefix(EscalationLimits.maxNotesLength))
                                }
                            }
                        ),
                        axis: .vertical
                    )
                    .lineLimit(2...4)
                    .font(.subheadline)
                    .foregroundStyle(onSurface)
                    .disabled(isReadOnly || isSubmitting)
                    .padding(12)
                    .background(sheetSurface, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10)
                            .stroke(outlineColor, lineWidth: 1)
                    )

                    if draft.notes.count >= EscalationLimits.maxNotesLength - 200 {
                        Text("\(draft.notes.count) / \(EscalationLimits.maxNotesLength)")
                            .font(.caption2)
                            .foregroundStyle(mutedText)
                    }
                }

                // Bottom Action Row: Speichern + Abschließen
                HStack(spacing: 12) {
                    Button {
                        Task { await saveProgress(item, forceCompleted: false) }
                    } label: {
                        Text(isSubmitting ? "Speichere…" : "Speichern")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(onSurface)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(outlineColor, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(isReadOnly || isSubmitting)
                    .opacity((isReadOnly || isSubmitting) ? 0.5 : 1)

                    Button {
                        Task { await saveProgress(item, forceCompleted: true) }
                    } label: {
                        Text(isSubmitting ? "Speichere…" : "Abschließen")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(onEmerald)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .background(emeraldAccent, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .disabled(isReadOnly || isSubmitting)
                    .opacity((isReadOnly || isSubmitting) ? 0.5 : 1)
                }

                HStack {
                    Spacer()
                    Button("Ausblenden") {
                        toggleExpanded(item)
                    }
                    .font(.caption)
                    .foregroundStyle(mutedText)
                }
            }
        }
        .padding(16)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(outlineColor, lineWidth: 1)
        )
    }

    // MARK: - Completed Card (Erledigt)

    private func completedCard(_ item: TimeoutEscalationItem) -> some View {
        let key = item.stableKey
        let isEditing = editingCompletedKey == key
        let isReopening = reopeningCompletedKey == key
        let isSubmitting = submittingKey == key
        let draft = draftFor(item)

        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 8) {
                Text("\(item.pupilName) · Klasse \(item.className)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(onSurface)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text("\(item.milestoneCount). Time-Out erledigt")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(emeraldSoft)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(emeraldAccent.opacity(0.2), in: Capsule())
                    .overlay(Capsule().stroke(emeraldAccent.opacity(0.5), lineWidth: 1))
            }

            labeledLifecycleStepper(for: item)

            VStack(alignment: .leading, spacing: 4) {
                Text("Bearbeitet von \(item.handledByShort ?? "—") · Abgeschlossen: \(EscalationDateHelper.formatViennaDateTime(item.completedAt ?? item.handledAt))")
                    .font(.caption)
                    .foregroundStyle(mutedText)
                if let scheduled = item.scheduledFor, !scheduled.isEmpty {
                    Text("Nachholtermin: \(EscalationDateHelper.formatViennaDateTime(scheduled))")
                        .font(.caption)
                        .foregroundStyle(mutedText)
                }
                if let channel = item.resolvedContactChannel {
                    let attempts = item.resolvedAttempts
                    Text("Kontakt: \(channel.label) (\(attempts) \(attempts == 1 ? "Versuch" : "Versuche"))")
                        .font(.caption)
                        .foregroundStyle(mutedText)
                }
                if let notes = item.notes, !notes.isEmpty {
                    Text("Notiz: \(notes)")
                        .font(.subheadline)
                        .foregroundStyle(onSurface)
                }
            }

            HStack(spacing: 10) {
                Button {
                    reopeningCompletedKey = nil
                    editingCompletedKey = isEditing ? nil : key
                } label: {
                    Label("Bearbeiten", systemImage: "pencil")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(onSurface)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(outlineColor, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(isReadOnly || isSubmitting)
                .opacity((isReadOnly || isSubmitting) ? 0.5 : 1)

                Button {
                    editingCompletedKey = nil
                    reopeningCompletedKey = isReopening ? nil : key
                } label: {
                    Label("Wieder öffnen", systemImage: "arrow.uturn.backward")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(onErrorContainer)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(errorContainer.opacity(0.28), in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.red.opacity(0.5), lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(isReadOnly || isSubmitting)
                .opacity((isReadOnly || isSubmitting) ? 0.5 : 1)
            }

            if isEditing {
                Divider().overlay(outlineColor)
                channelChipRow(for: item, selectedChannel: draft.contactChannel, disabled: isReadOnly || isSubmitting)
                followUpDateRow(for: item, date: draft.scheduledDate, disabled: isReadOnly || isSubmitting)
                TextField(
                    "Notizen…",
                    text: Binding(
                        get: { draftFor(item).notes },
                        set: { newVal in
                            updateDraft(for: item) { d in
                                d.notes = String(newVal.prefix(EscalationLimits.maxNotesLength))
                            }
                        }
                    ),
                    axis: .vertical
                )
                .lineLimit(2...4)
                .font(.subheadline)
                .foregroundStyle(onSurface)
                .disabled(isReadOnly || isSubmitting)
                .padding(12)
                .background(sheetSurface, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(outlineColor, lineWidth: 1))

                HStack(spacing: 10) {
                    Button {
                        editingCompletedKey = nil
                    } label: {
                        Text("Abbrechen")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(mutedText)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(outlineColor, lineWidth: 1))
                    }
                    .buttonStyle(.plain)

                    Button {
                        Task { await saveProgress(item, preserveCompleted: true) }
                    } label: {
                        Text(isSubmitting ? "Speichere…" : "Speichern")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(onPrimary)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(primaryAccent, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .disabled(isReadOnly || isSubmitting)
                }
            }

            if isReopening {
                Divider().overlay(outlineColor)
                Text("GRUND FÜR WIEDERÖFFNUNG (OPTIONAL)")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(mutedText)
                TextField(
                    "z. B. Nachholtermin unentschuldigt versäumt",
                    text: Binding(
                        get: { draftFor(item).reopenReason },
                        set: { newVal in
                            updateDraft(for: item) { d in
                                d.reopenReason = String(newVal.prefix(EscalationLimits.maxReopenReasonLength))
                            }
                        }
                    ),
                    axis: .vertical
                )
                .lineLimit(2...3)
                .font(.subheadline)
                .foregroundStyle(onSurface)
                .disabled(isReadOnly || isSubmitting)
                .padding(12)
                .background(sheetSurface, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(outlineColor, lineWidth: 1))

                HStack(spacing: 10) {
                    Button {
                        reopeningCompletedKey = nil
                    } label: {
                        Text("Abbrechen")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(mutedText)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(outlineColor, lineWidth: 1))
                    }
                    .buttonStyle(.plain)

                    Button {
                        Task { await reopenEscalation(item) }
                    } label: {
                        Text(isSubmitting ? "Öffne…" : "Jetzt wieder öffnen")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.white)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(Color.red, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .disabled(isReadOnly || isSubmitting)
                }
            }
        }
        .padding(16)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(outlineColor, lineWidth: 1)
        )
    }

    // MARK: - Subcomponents

    private func channelChipRow(
        for item: TimeoutEscalationItem,
        selectedChannel: EscalationContactChannel?,
        disabled: Bool
    ) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(EscalationContactChannel.allCases) { channel in
                    let isSelected = selectedChannel == channel
                    Button {
                        updateDraft(for: item) { d in
                            d.contactChannel = isSelected ? nil : channel
                        }
                    } label: {
                        Text(channel.label)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(isSelected ? onPrimary : mutedText)
                            .padding(.horizontal, 14)
                            .frame(minHeight: 36)
                            .background(isSelected ? primaryAccent : sheetSurface, in: Capsule())
                            .overlay(
                                Capsule()
                                    .stroke(isSelected ? Color.clear : outlineColor, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(disabled)
                }
            }
        }
    }

    private func followUpDateRow(
        for item: TimeoutEscalationItem,
        date: Date?,
        disabled: Bool
    ) -> some View {
        HStack(spacing: 8) {
            Button {
                tempPickedDate = date ?? Date().addingTimeInterval(86400)
                datePickerItem = item
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "calendar")
                        .foregroundStyle(primarySoft)
                    Text("Nachholtermin")
                        .font(.subheadline)
                        .foregroundStyle(mutedText)
                    Spacer()
                    Text(date != nil ? EscalationDateHelper.formatViennaDateTime(date!) : "Wählen…")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(date != nil ? onSurface : mutedText)
                }
            }
            .buttonStyle(.plain)
            .disabled(disabled)

            if date != nil && !disabled {
                Button {
                    updateDraft(for: item) { d in
                        d.scheduledDate = nil
                    }
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(mutedText)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Nachholtermin entfernen")
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 48)
        .background(sheetSurface, in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(outlineColor, lineWidth: 1)
        )
    }

    private func timeoutHistorySection(for item: TimeoutEscalationItem) -> some View {
        let key = item.stableKey
        let isHistoryExpanded = expandedHistoryKeys.contains(key)
        let history = item.timeoutsHistory ?? []

        return VStack(alignment: .leading, spacing: 0) {
            Button {
                if isHistoryExpanded {
                    expandedHistoryKeys.remove(key)
                } else {
                    expandedHistoryKeys.insert(key)
                }
            } label: {
                HStack {
                    Image(systemName: "doc.text")
                        .foregroundStyle(primarySoft)
                    Text("Protokoll aller Time-Outs (\(item.totalTimeouts))")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(onSurface)
                    Spacer()
                    Text(isHistoryExpanded ? "Ausblenden" : "Anzeigen")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(primarySoft)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }
            .buttonStyle(.plain)

            if isHistoryExpanded {
                Divider().overlay(outlineColor.opacity(0.6))
                if history.isEmpty {
                    Text("Keine Time-Out-Einträge im Verlauf gefunden.")
                        .font(.caption)
                        .foregroundStyle(mutedText)
                        .padding(12)
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(history) { row in
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 8) {
                                    Text(EscalationDateHelper.formatViennaDate(row.sentAt))
                                        .font(.caption.weight(.medium))
                                        .foregroundStyle(onSurface)
                                    Text("von \(row.sentByShort ?? "Unbekannt")")
                                        .font(.caption2)
                                        .foregroundStyle(mutedText)
                                }
                                Text("Auftrag: \(row.taskAssignment.isEmpty ? "—" : row.taskAssignment)")
                                    .font(.caption)
                                    .foregroundStyle(mutedText)
                            }
                        }
                    }
                    .padding(12)
                }
            }
        }
        .background(inputSurface, in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(outlineColor.opacity(0.7), lineWidth: 1)
        )
    }

    private func viennaDatePickerSheet(for item: TimeoutEscalationItem) -> some View {
        NavigationStack {
            VStack {
                DatePicker(
                    "Nachholtermin (Wien)",
                    selection: $tempPickedDate,
                    displayedComponents: [.date, .hourAndMinute]
                )
                .datePickerStyle(.graphical)
                .environment(\.timeZone, EscalationDateHelper.viennaTimeZone)
                .environment(\.locale, Locale(identifier: "de_AT"))
                .padding()
                Spacer()
            }
            .navigationTitle("Nachholtermin (Wien)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abbrechen") { datePickerItem = nil }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Übernehmen") {
                        updateDraft(for: item) { d in
                            d.scheduledDate = tempPickedDate
                        }
                        datePickerItem = nil
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    // MARK: - Lifecycle Stepper

    private func lifecycleSteps(for item: TimeoutEscalationItem) -> (LifecycleStepState, LifecycleStepState, LifecycleStepState) {
        let status = item.resolvedStatus
        let hasOutreach = status == .contactPending || status == .scheduled || status == .completed ||
            (item.parentContactedAt != nil && !(item.parentContactedAt?.isEmpty ?? true)) ||
            item.resolvedAttempts > 0
        let hasSchedule = status == .scheduled || status == .completed ||
            (item.scheduledFor != nil && !(item.scheduledFor?.isEmpty ?? true))
        let isCompleted = status == .completed

        let step1: LifecycleStepState = (isCompleted || hasSchedule || hasOutreach) ? .done : .active
        let step2: LifecycleStepState = isCompleted ? .done : ((hasSchedule || hasOutreach) ? .active : .idle)
        let step3: LifecycleStepState = isCompleted ? .done : .idle
        return (step1, step2, step3)
    }

    private func labeledLifecycleStepper(for item: TimeoutEscalationItem) -> some View {
        let (s1, s2, s3) = lifecycleSteps(for: item)
        return HStack(alignment: .top, spacing: 4) {
            stepNode("Elternkontakt", state: s1)
            Rectangle()
                .fill(s1 == .done ? emeraldAccent : outlineColor)
                .frame(width: 24, height: 2)
                .padding(.top, 9)
            stepNode("Nachholtermin", state: s2)
            Rectangle()
                .fill(s2 == .done ? emeraldAccent : outlineColor)
                .frame(width: 24, height: 2)
                .padding(.top, 9)
            stepNode("Abgeschlossen", state: s3)
        }
    }

    private func stepNode(_ label: String, state: LifecycleStepState) -> some View {
        VStack(spacing: 6) {
            ZStack {
                switch state {
                case .done:
                    Circle()
                        .fill(emeraldAccent)
                        .frame(width: 20, height: 20)
                    Image(systemName: "checkmark")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(onEmerald)
                case .active:
                    Circle()
                        .fill(primaryAccent)
                        .frame(width: 20, height: 20)
                    Circle()
                        .fill(onPrimary)
                        .frame(width: 8, height: 8)
                case .idle:
                    Circle()
                        .fill(Color(red: 0.16, green: 0.21, blue: 0.28))
                        .frame(width: 20, height: 20)
                        .overlay(Circle().stroke(outlineColor, lineWidth: 1))
                }
            }
            Text(label)
                .font(.caption2.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .foregroundStyle(
                    state == .done ? emeraldSoft : (state == .active ? primarySoft : mutedText)
                )
        }
        .frame(maxWidth: .infinity)
    }

    private func compactLifecycleIndicator(for item: TimeoutEscalationItem) -> some View {
        let (s1, s2, s3) = lifecycleSteps(for: item)
        return HStack(spacing: 6) {
            compactDot(s1)
            Rectangle()
                .fill(s1 == .done ? emeraldAccent : outlineColor)
                .frame(height: 2)
            compactDot(s2)
            Rectangle()
                .fill(s2 == .done ? emeraldAccent : outlineColor)
                .frame(height: 2)
            compactDot(s3)
        }
        .frame(maxWidth: .infinity)
    }

    private func compactDot(_ state: LifecycleStepState) -> some View {
        Circle()
            .fill(
                state == .done ? emeraldAccent : (state == .active ? primaryAccent : Color(red: 0.16, green: 0.21, blue: 0.28))
            )
            .frame(width: 14, height: 14)
            .overlay(
                Circle().stroke(state == .idle ? outlineColor : Color.clear, lineWidth: 1)
            )
    }

    private func reopenInfoText(_ item: TimeoutEscalationItem, reopenedAt: String) -> String {
        var text = "Wieder geöffnet am \(EscalationDateHelper.formatViennaDateTime(reopenedAt))"
        if let by = item.reopenedByShort, !by.isEmpty {
            text += " von \(by)"
        }
        if let reason = item.reopenReason, !reason.isEmpty {
            text += " · Grund: \(reason)"
        }
        return text
    }

    // MARK: - State & Networking

    private func draftFor(_ item: TimeoutEscalationItem) -> EscalationDraft {
        store.draftFor(item)
    }

    private func updateDraft(for item: TimeoutEscalationItem, _ mutate: (inout EscalationDraft) -> Void) {
        store.updateDraft(for: item, mutate)
    }

    private func toggleExpanded(_ item: TimeoutEscalationItem) {
        store.toggleExpanded(item)
    }

    private func loadData(resetDraftsForKeys: Set<String> = []) async {
        if let pendingCount = await store.loadData(api: api, resetDraftsForKeys: resetDraftsForKeys) {
            onPendingCountChanged(pendingCount)
        } else if store.isForbidden {
            onForbidden()
        }
    }

    private func saveProgress(
        _ item: TimeoutEscalationItem,
        forceCompleted: Bool = false,
        preserveCompleted: Bool = false
    ) async {
        guard !isReadOnly else { return }
        let key = item.stableKey
        let draft = draftFor(item)
        let scheduledIso = draft.scheduledDate.map { EscalationDateHelper.toUTCISO($0) }
        let trimmedNotes = draft.notes
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .prefix(EscalationLimits.maxNotesLength)
        let notesText: String? = trimmedNotes.isEmpty ? nil : String(trimmedNotes)

        let nextStatus: EscalationStatus
        if forceCompleted || preserveCompleted {
            nextStatus = .completed
        } else if scheduledIso != nil {
            nextStatus = .scheduled
        } else {
            nextStatus = .contactPending
        }

        let finalNotes = notesText ?? (forceCompleted ? "Eltern verständigt & Nachholtermin am Nachmittag abgeschlossen" : nil)
        let logAttempt: Bool? = (!forceCompleted && !preserveCompleted && !draft.contactAttemptsModified)
            ? (draft.contactChannel != nil)
            : nil
        let explicitAttempts: Int? = (!forceCompleted && !preserveCompleted && draft.contactAttemptsModified)
            ? draft.contactAttempts
            : nil

        submittingKey = key
        store.errorMessage = nil
        do {
            try await api.updateTimeoutEscalation(
                UpdateTimeoutEscalationRequest(
                    pupilId: item.pupilId,
                    milestoneCount: item.milestoneCount,
                    status: nextStatus,
                    contactChannel: draft.contactChannel,
                    includeContactChannel: true,
                    logContactAttempt: logAttempt,
                    contactAttempts: explicitAttempts,
                    scheduledFor: scheduledIso,
                    includeScheduledFor: true,
                    notes: finalNotes,
                    includeNotes: true
                )
            )
            editingCompletedKey = nil
            await loadData(resetDraftsForKeys: [key])
            if forceCompleted {
                store.activeTab = .completed
            } else if !preserveCompleted && store.activeTab == .open {
                store.activeTab = .inProgress
            }
            Haptics.notify(.success)
        } catch let apiError as APIError {
            if case .serverError(let status, let msg, _) = apiError, status == 403 {
                store.errorMessage = msg
                store.isForbidden = true
                onForbidden()
            } else {
                store.errorMessage = apiError.errorDescription ?? "Fehler beim Speichern der Time-Out-Eskalation."
            }
            Haptics.notify(.error)
        } catch {
            store.errorMessage = "Fehler beim Speichern der Time-Out-Eskalation."
            Haptics.notify(.error)
        }
        submittingKey = nil
    }

    private func reopenEscalation(_ item: TimeoutEscalationItem) async {
        guard !isReadOnly else { return }
        let key = item.stableKey
        let draft = draftFor(item)
        let trimmedReason = draft.reopenReason
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .prefix(EscalationLimits.maxReopenReasonLength)
        let reason: String? = trimmedReason.isEmpty ? nil : String(trimmedReason)

        submittingKey = key
        store.errorMessage = nil
        do {
            try await api.updateTimeoutEscalation(
                UpdateTimeoutEscalationRequest(
                    pupilId: item.pupilId,
                    milestoneCount: item.milestoneCount,
                    status: .open,
                    reopenReason: reason,
                    includeReopenReason: true
                )
            )
            reopeningCompletedKey = nil
            editingCompletedKey = nil
            await loadData(resetDraftsForKeys: [key])
            store.activeTab = .open
            store.expandedKeys.insert(key)
            Haptics.notify(.success)
        } catch let apiError as APIError {
            if case .serverError(let status, let msg, _) = apiError, status == 403 {
                store.errorMessage = msg
                store.isForbidden = true
                onForbidden()
            } else {
                store.errorMessage = apiError.errorDescription ?? "Fehler beim Wiederöffnen der Time-Out-Eskalation."
            }
            Haptics.notify(.error)
        } catch {
            store.errorMessage = "Fehler beim Wiederöffnen der Time-Out-Eskalation."
            Haptics.notify(.error)
        }
        submittingKey = nil
    }
}
