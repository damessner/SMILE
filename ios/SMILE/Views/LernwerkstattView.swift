import SwiftUI

private enum HistoryDatePreset: String, CaseIterable, Identifiable {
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

struct LernwerkstattView: View {
    @EnvironmentObject var api: APIClient
    var isReadOnly: Bool = false
    var refreshTick: Int = 0
    var onActiveCountChanged: (Int) -> Void

    private static let historyPageSize = 50
    @State private var lastHandledRefreshTick = 0

    @State private var activeItems: [TimeoutIncident] = []
    @State private var historyItems: [TimeoutIncident] = []
    @State private var historyTotal = 0
    @State private var historyHasMore = false
    @State private var isLoadingHistory = false
    @State private var isLoadingMoreHistory = false
    @State private var historySearchQuery = ""
    @State private var historyDatePreset: HistoryDatePreset = .hours48
    @State private var customFromDate = Calendar.current.date(byAdding: .day, value: -30, to: Date()) ?? Date()
    @State private var customToDate = Date()
    @State private var showHistory = false
    @State private var isLoading = false
    @State private var errorMessage: String?

    @State private var resolvingItem: TimeoutIncident?
    @State private var noShowItem: TimeoutIncident?
    @State private var resolutionNote = ""
    @State private var resolveError: String?

    @State private var behaviorTags: [BehaviorTag] = []
    @State private var kvClassIds: Set<Int> = []
    @State private var editingItem: TimeoutIncident?
    @State private var editTaskAssignment = ""
    @State private var editTagId: String? = nil
    @State private var editResolutionNote = ""
    @State private var isSavingEdit = false
    @State private var editError: String?

    private func canEditTimeout(_ item: TimeoutIncident) -> Bool {
        guard !isReadOnly, let user = api.currentUser, user.viewAs != true else { return false }
        if user.isSchoolLeadership { return true }
        if let tid = user.teacherId, item.sent_by_teacher_id == tid { return true }
        if kvClassIds.contains(item.class_id) { return true }
        return false
    }

    private func beginEditing(_ item: TimeoutIncident) {
        editingItem = item
        editTaskAssignment = item.task_assignment
        editTagId = item.tag_id
        editResolutionNote = item.resolution_note ?? ""
        editError = nil
    }

    private var historyDateError: String? {
        guard historyDatePreset == .custom else { return nil }
        let fromIso = formatIsoDate(customFromDate)
        let toIso = formatIsoDate(customToDate)
        return fromIso > toIso ? "Das Startdatum darf nicht nach dem Enddatum liegen." : nil
    }

    private var inTransitItems: [TimeoutIncident] {
        activeItems.filter { !$0.isArrived }
    }

    private var inRoomItems: [TimeoutIncident] {
        activeItems.filter { $0.isArrived }
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 10) {
                Picker("Ansicht", selection: $showHistory) {
                    Text("Aktiv (\(activeItems.count))").tag(false)
                    Text("Verlauf (\(historyTotal > 0 ? historyTotal : historyItems.count))").tag(true)
                }
                .pickerStyle(.segmented)

                if !showHistory {
                    HStack(spacing: 8) {
                        Label("Unterwegs: \(inTransitItems.count)", systemImage: "figure.walk")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.orange)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(Color.orange.opacity(0.16), in: Capsule())

                        Label("Im Raum: \(inRoomItems.count)", systemImage: "checkmark.circle.fill")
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
                            TextField("Schüler*in suchen…", text: $historySearchQuery)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .onSubmit {
                                    Task { await reloadHistory() }
                                }
                            if !historySearchQuery.isEmpty {
                                Button {
                                    historySearchQuery = ""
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
                                        historyDatePreset = preset
                                        Task { await reloadHistory() }
                                    } label: {
                                        Text(preset.label)
                                            .font(.caption.weight(.semibold))
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 6)
                                            .background(
                                                historyDatePreset == preset
                                                    ? Color.orange.opacity(0.25)
                                                    : Color.white.opacity(0.08),
                                                in: Capsule()
                                            )
                                            .foregroundStyle(historyDatePreset == preset ? .orange : .primary)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                        if historyDatePreset == .custom {
                            HStack(spacing: 12) {
                                DatePicker("Von", selection: $customFromDate, displayedComponents: .date)
                                    .labelsHidden()
                                    .onChange(of: customFromDate) { _, _ in
                                        Task { await reloadHistory() }
                                    }
                                Text("–")
                                    .foregroundStyle(.secondary)
                                DatePicker("Bis", selection: $customToDate, displayedComponents: .date)
                                    .labelsHidden()
                                    .onChange(of: customToDate) { _, _ in
                                        Task { await reloadHistory() }
                                    }
                                Spacer()
                            }
                        }

                        if let dateError = historyDateError {
                            Text(dateError)
                                .font(.caption)
                                .foregroundStyle(.red)
                        }

                        if historyTotal > 0 {
                            Text("\(historyItems.count) von \(historyTotal) Einträgen")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .padding()
            .background(Color(red: 0.05, green: 0.07, blue: 0.12))

            if let error = errorMessage {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .padding(8)
            }

            let items = showHistory ? historyItems : (inTransitItems + inRoomItems)

            if (isLoading || (showHistory && isLoadingHistory)) && items.isEmpty {
                Spacer()
                ProgressView("Lernwerkstatt wird geladen…")
                Spacer()
            } else if items.isEmpty {
                ContentUnavailableView(
                    showHistory ? "Noch keine abgeschlossenen Einträge" : "Lernwerkstatt ist aktuell frei",
                    systemImage: showHistory ? "clock" : "checkmark.seal.fill",
                    description: Text(
                        showHistory
                            ? "Abgeschlossene Time-Outs und Cool-Downs erscheinen hier."
                            : "Momentan befindet sich kein*e Schüler*in im Time-Out oder Cool-Down."
                    )
                )
            } else {
                List {
                    ForEach(items) { item in
                        incidentRow(item)
                            .listRowBackground(Color(red: 0.06, green: 0.08, blue: 0.13))
                    }
                    if showHistory && historyHasMore {
                        HStack {
                            Spacer()
                            Button {
                                Task { await loadMoreHistory() }
                            } label: {
                                if isLoadingMoreHistory {
                                    ProgressView()
                                } else {
                                    let remaining = max(1, historyTotal - historyItems.count)
                                    let nextBatch = min(Self.historyPageSize, remaining)
                                    Text("Mehr laden (\(nextBatch) weitere)")
                                        .font(.subheadline.weight(.semibold))
                                }
                            }
                            .buttonStyle(.bordered)
                            .tint(.orange)
                            .disabled(isLoadingMoreHistory || historyDateError != nil)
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
        .sheet(item: $editingItem) { item in
            let isResolved = item.status == "resolved" || item.status == "no_show"
            let hasAssignmentOrTag = item.isCooldown
                || !editTaskAssignment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                || editTagId != nil
            NavigationStack {
                Form {
                    Section("Schüler*in") {
                        LabeledContent("Name", value: item.pupil_name ?? "Schüler*in #\(item.pupil_id)")
                        LabeledContent("Klasse", value: item.class_name ?? "–")
                        LabeledContent("Art", value: item.isCooldown ? "❄️ Cool-Down" : "⏱️ Time-Out")
                    }

                    if let editError {
                        Section {
                            Text(editError)
                                .foregroundStyle(.red)
                                .font(.footnote)
                        }
                    }

                    BehaviorTagGrid(
                        targetType: item.isCooldown ? "cooldown" : "timeout",
                        tags: behaviorTags,
                        selectedTagId: $editTagId,
                        accentColor: item.isCooldown ? .cyan : .orange
                    )

                    Section(item.isCooldown ? "Notiz (optional)" : "Arbeitsauftrag") {
                        if !item.isCooldown {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 6) {
                                    ForEach(TimeoutAssignmentPresets.all, id: \.self) { preset in
                                        Button {
                                            Haptics.impact(.light)
                                            editTaskAssignment = TimeoutAssignmentPresets.append(preset, to: editTaskAssignment)
                                        } label: {
                                            Text("+ \(preset)")
                                                .font(.caption.weight(.semibold))
                                                .padding(.horizontal, 10)
                                                .padding(.vertical, 6)
                                                .background(Color.orange.opacity(0.16), in: Capsule())
                                                .overlay(
                                                    Capsule()
                                                        .stroke(Color.orange.opacity(0.35), lineWidth: 1)
                                                )
                                                .foregroundStyle(.orange)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                                .padding(.vertical, 2)
                            }
                        }
                        TextField(
                            item.isCooldown
                                ? "Kurze Notiz zum Cool-Down…"
                                : "z. B. Buch S. 42 Nr. 1–4 fertigstellen",
                            text: $editTaskAssignment,
                            axis: .vertical
                        )
                        .lineLimit(3...5)
                    }

                    if isResolved {
                        Section("Rückmeldung aus der Lernwerkstatt") {
                            TextField("Rückmeldung bearbeiten…", text: $editResolutionNote, axis: .vertical)
                                .lineLimit(2...4)
                        }
                    }
                }
                .navigationTitle(item.isCooldown ? "Cool-Down bearbeiten" : "Time-Out bearbeiten")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Abbrechen") { editingItem = nil }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Speichern") {
                            Task {
                                await completeEdit(item)
                            }
                        }
                        .fontWeight(.bold)
                        .disabled(isSavingEdit || !hasAssignmentOrTag)
                    }
                }
            }
            .presentationDetents([.medium, .large])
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

                if canEditTimeout(item) {
                    Button {
                        Haptics.impact(.light)
                        beginEditing(item)
                    } label: {
                        Image(systemName: "pencil")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .padding(6)
                            .background(Color.white.opacity(0.08), in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(item.isCooldown ? "Cool-Down bearbeiten" : "Time-Out bearbeiten")
                }
            }

            HStack(spacing: 8) {
                Text(item.pupil_name ?? "Schüler*in #\(item.pupil_id)")
                    .font(.headline.weight(.bold))
                    .foregroundStyle(.white)
                if let tagLabel = item.tag_label, !tagLabel.isEmpty {
                    BehaviorTagChip(label: tagLabel, color: item.isCooldown ? .cyan : .orange)
                }
            }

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

    private func resolvedHistoryDateBounds() -> (from: String?, to: String?) {
        let now = Date()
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

    private func loadData() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        let bounds = resolvedHistoryDateBounds()
        let query = historySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasDateError = historyDateError != nil

        do {
            async let activeReq = api.getActiveTimeouts()
            async let tagsReq: [BehaviorTag]? = try? api.getBehaviorTags()
            async let classesReq: [SchoolClass]? = try? api.getClasses()
            async let historyReq: TimeoutHistoryPage? = hasDateError
                ? nil
                : try? api.getTimeoutHistory(
                    q: query.isEmpty ? nil : query,
                    from: bounds.from,
                    to: bounds.to,
                    limit: Self.historyPageSize,
                    offset: 0,
                    includeMeta: true
                )

            let (active, loadedTags, loadedClasses, historyPage) = try await (activeReq, tagsReq, classesReq, historyReq)
            self.activeItems = active
            if let loadedTags {
                self.behaviorTags = loadedTags
            }
            if let loadedClasses {
                self.kvClassIds = Set(loadedClasses.filter { $0.isKv == true }.map(\.id))
            }
            if let page = historyPage {
                self.historyItems = page.items
                self.historyTotal = page.total
                self.historyHasMore = page.hasMore
            } else if !hasDateError {
                self.historyItems = []
                self.historyTotal = 0
                self.historyHasMore = false
            }
            onActiveCountChanged(active.count)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func reloadHistory() async {
        guard historyDateError == nil else { return }
        isLoadingHistory = true
        errorMessage = nil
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
            self.historyItems = page.items
            self.historyTotal = page.total
            self.historyHasMore = page.hasMore
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadMoreHistory() async {
        guard !isLoadingMoreHistory, historyHasMore, historyDateError == nil else { return }
        isLoadingMoreHistory = true
        errorMessage = nil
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
            self.historyItems = merged
            self.historyTotal = page.total
            self.historyHasMore = page.hasMore
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func formatIsoDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    private func completeCheckIn(_ item: TimeoutIncident) async {
        errorMessage = nil
        do {
            try await api.checkInTimeout(id: item.id, pupilName: item.pupilName, className: item.className)
            Haptics.notify(.success)
            await loadData()
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func completeNoShow(_ item: TimeoutIncident) async {
        errorMessage = nil
        do {
            try await api.markTimeoutNoShow(id: item.id, pupilName: item.pupilName, className: item.className)
            Haptics.notify(.success)
            noShowItem = nil
            await loadData()
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func completeEdit(_ item: TimeoutIncident) async {
        isSavingEdit = true
        editError = nil
        defer { isSavingEdit = false }

        let isResolved = item.status == "resolved" || item.status == "no_show"
        do {
            try await api.updateTimeout(
                id: item.id,
                taskAssignment: editTaskAssignment,
                tagId: editTagId,
                includeTagId: true,
                resolutionNote: isResolved ? editResolutionNote : nil,
                includeResolutionNote: isResolved
            )
            Haptics.notify(.success)
            editingItem = nil
            await loadData()
        } catch {
            Haptics.notify(.error)
            editError = error.localizedDescription
        }
    }

    private func completeResolve(_ item: TimeoutIncident) async {
        resolveError = nil
        do {
            try await api.resolveTimeout(id: item.id, resolutionNote: resolutionNote, pupilName: item.pupilName, className: item.className)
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
