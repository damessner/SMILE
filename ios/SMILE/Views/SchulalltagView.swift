import SwiftUI

struct PupilRowSummary: Equatable {
    var greenCount: Int = 0
    var yellowCount: Int = 0
    var redCount: Int = 0
    var timeoutCount: Int = 0
    var cooldownCount: Int = 0
    var activeIncident: TimeoutIncident? = nil

    static let empty = PupilRowSummary()
}

func buildRowSummaries(
    cards: [ClassCardItem],
    timeouts: [TimeoutIncident]
) -> [Int: PupilRowSummary] {
    var summaries: [Int: PupilRowSummary] = [:]

    for card in cards {
        switch card.card_type {
        case "green":
            summaries[card.pupil_id, default: PupilRowSummary()].greenCount += 1
        case "yellow":
            summaries[card.pupil_id, default: PupilRowSummary()].yellowCount += 1
        case "red":
            summaries[card.pupil_id, default: PupilRowSummary()].redCount += 1
        default:
            break
        }
    }

    for incident in timeouts {
        var summary = summaries[incident.pupil_id] ?? PupilRowSummary()
        if incident.isCooldown {
            summary.cooldownCount += 1
        } else {
            summary.timeoutCount += 1
        }
        if incident.status == "active" && summary.activeIncident == nil {
            summary.activeIncident = incident
        }
        summaries[incident.pupil_id] = summary
    }

    return summaries
}

struct BehaviorOverviewClassGroup: Identifiable, Equatable {
    let classId: Int
    let className: String
    let grade: Int
    let pupils: [BehaviorOverviewPupil]

    var id: Int { classId }
}

func filterAndGroupBehaviorOverviewPupils(
    pupils: [BehaviorOverviewPupil],
    searchQuery: String,
    selectedRankFilter: AssessmentRank?
) -> [BehaviorOverviewClassGroup] {
    let trimmed = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    let filtered = pupils.filter { pupil in
        if let rankFilter = selectedRankFilter {
            guard let rawRank = pupil.rank, AssessmentRank(rawValue: rawRank) == rankFilter else {
                return false
            }
        }
        guard !trimmed.isEmpty else { return true }
        return pupil.fullName.localizedCaseInsensitiveContains(trimmed)
            || pupil.className.localizedCaseInsensitiveContains(trimmed)
            || "Klasse \(pupil.className)".localizedCaseInsensitiveContains(trimmed)
    }

    var order: [Int] = []
    var byClass: [Int: [BehaviorOverviewPupil]] = [:]
    for pupil in filtered {
        if byClass[pupil.classId] == nil {
            order.append(pupil.classId)
        }
        byClass[pupil.classId, default: []].append(pupil)
    }

    let groups: [BehaviorOverviewClassGroup] = order.compactMap { classId in
        guard let groupPupils = byClass[classId], let first = groupPupils.first else {
            return nil
        }
        return BehaviorOverviewClassGroup(
            classId: classId,
            className: first.className,
            grade: first.grade,
            pupils: groupPupils
        )
    }

    return groups.sorted { lhs, rhs in
        if lhs.grade != rhs.grade {
            return lhs.grade < rhs.grade
        }
        return lhs.className.localizedCompare(rhs.className) == .orderedAscending
    }
}

struct SchulalltagView: View {
    @EnvironmentObject var api: APIClient
    let user: User
    var refreshTick: Int = 0
    var onActiveCountChanged: (Int) -> Void
    var onSelectedClassChanged: (Int?) -> Void = { _ in }

    @State private var lastHandledRefreshTick = 0

    @State private var classes: [SchoolClass] = []
    @State private var selectedClassId: Int?
    @State private var isAllClassesMode = false
    @State private var behaviorOverview: BehaviorOverview?
    @State private var isLoadingOverview = false
    @State private var suppressedClassChangeId: Int?
    @State private var pupils: [PupilWithData] = []
    @State private var classCards: [ClassCardItem] = []
    @State private var classTimeouts: [TimeoutIncident] = []
    @State private var classAbsences: [WebUntisAbsenceItem] = []
    @State private var absencesStatus: ClassAbsencesStatus = .idle
    @State private var rowSummaries: [Int: PupilRowSummary] = [:]
    @State private var behaviorTags: [BehaviorTag] = []
    @State private var timetable: TimetableResponse?

    @State private var searchQuery = ""
    @State private var selectedRankFilter: AssessmentRank? = nil
    @State private var hideAbsent = false
    @State private var absenceClockTick = Date()
    @State private var isLoading = false
    @State private var errorMessage: String?

    @State private var pendingAction: PendingPupilAction?
    @State private var selectedPupilHistory: PupilWithData?
    @State private var selectedPupilHistoryReadOnly = false
    @State private var historyReloadTick = 0

    // Multi-select & bulk card state
    @State private var isSelectionMode = false
    @State private var selectedPupilIds: Set<Int> = []
    @State private var wholeClassSelectionActive = false
    @State private var pendingBulkCardType: BulkCardKind?
    @State private var undoBatch: BulkUndoBatch?
    @State private var undoDismissTask: Task<Void, Never>?
    @State private var isUndoingBulk = false

    private static let maxBulkSelection = 60

    enum BulkCardKind: String, Identifiable {
        case green
        case yellow

        var id: String { rawValue }

        var title: String {
            switch self {
            case .green: return "Grüne Karte (Sammelvergabe)"
            case .yellow: return "Gelbe Karte (Sammelvergabe)"
            }
        }

        var subtitle: String {
            switch self {
            case .green: return "Positive Anerkennung für alle ausgewählten Schüler*innen."
            case .yellow: return "Verwarnung für alle ausgewählten Schüler*innen."
            }
        }

        var accentColor: Color {
            switch self {
            case .green: return .green
            case .yellow: return .yellow
            }
        }
    }

    struct BulkUndoBatch: Identifiable, Equatable {
        let id = UUID()
        let cardIds: [String]
        let cardType: String
        let count: Int
    }

    struct PendingPupilAction: Identifiable {
        let id = UUID()
        let pupil: PupilWithData
        let kind: ActionKind

        enum ActionKind {
            case green
            case yellow
            case red
            case timeout
            case cooldown

            var targetType: String {
                switch self {
                case .green: return "green"
                case .yellow: return "yellow"
                case .red: return "red"
                case .timeout: return "timeout"
                case .cooldown: return "cooldown"
                }
            }

            var title: String {
                switch self {
                case .green: return "Grüne Karte vergeben"
                case .yellow: return "Gelbe Karte vergeben"
                case .red: return "Rote Karte vergeben"
                case .timeout: return "Time-Out (Lernwerkstatt)"
                case .cooldown: return "Cool-Down (Beruhigungsphase)"
                }
            }

            var subtitle: String {
                switch self {
                case .green: return "Positive Anerkennung für besonderes Engagement oder Verhalten."
                case .yellow: return "Verwarnung im Unterricht (3 aktive Gelbe Karten = Rangabstufung)."
                case .red: return "Disziplinarkarte mit direkter Rangabstufung."
                case .timeout: return "Schüler*in mit Arbeitsauftrag in die Lernwerkstatt schicken."
                case .cooldown: return "Kurze Auszeit ohne Rangverlust oder Disziplinarfolge."
                }
            }

            var accentColor: Color {
                switch self {
                case .green: return .green
                case .yellow: return .yellow
                case .red: return .red
                case .timeout: return .orange
                case .cooldown: return .cyan
                }
            }

            var tagTargetType: String {
                switch self {
                case .green: return "green"
                case .yellow: return "yellow"
                case .red: return "red"
                case .timeout: return "timeout"
                case .cooldown: return "cooldown"
                }
            }
        }
    }

    private var isReadOnly: Bool {
        user.viewAs == true
    }

    private var currentClass: SchoolClass? {
        classes.first(where: { $0.id == selectedClassId })
    }

    private var displayedSubjectCode: String? {
        if let lesson = timetable?.currentLesson, lesson.classId == selectedClassId {
            return lesson.subjectCode
        }
        return nil
    }

    private var activeAbsenceByPupilId: [Int: ActivePupilAbsence] {
        AbsenceEvaluator.buildActiveAbsenceMap(from: classAbsences, at: absenceClockTick)
    }

    private var baseFilteredPupils: [PupilWithData] {
        pupils.filter { p in
            let matchesSearch = searchQuery.isEmpty || p.fullName.localizedCaseInsensitiveContains(searchQuery)
            let matchesRank = selectedRankFilter == nil || p.effectiveRank(forSubject: displayedSubjectCode) == selectedRankFilter
            return matchesSearch && matchesRank
        }
    }

    private var absentPupilCount: Int {
        let activeMap = activeAbsenceByPupilId
        return baseFilteredPupils.filter { activeMap[$0.id] != nil }.count
    }

    private var filteredPupils: [PupilWithData] {
        guard hideAbsent else { return baseFilteredPupils }
        let activeMap = activeAbsenceByPupilId
        return baseFilteredPupils.filter { activeMap[$0.id] == nil }
    }

    private var selectedAbsentCount: Int {
        let activeMap = activeAbsenceByPupilId
        return pupils.filter { selectedPupilIds.contains($0.id) && activeMap[$0.id] != nil }.count
    }

    private var skippedAbsentIds: [Int] {
        AbsenceEvaluator.computeSkippedAbsentIds(
            baseFilteredPupilIds: baseFilteredPupils.map(\.id),
            activeAbsenceIds: Set(activeAbsenceByPupilId.keys),
            selectedIds: selectedPupilIds,
            wholeClassSelectionActive: wholeClassSelectionActive
        )
    }

    private var overviewGroups: [BehaviorOverviewClassGroup] {
        guard let pupils = behaviorOverview?.pupils, !pupils.isEmpty else { return [] }
        return filterAndGroupBehaviorOverviewPupils(
            pupils: pupils,
            searchQuery: searchQuery,
            selectedRankFilter: selectedRankFilter
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            // Top Timetable & Class Controls
            headerBar

            if let error = errorMessage {
                HStack {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.red)
                    Spacer()
                    Button("Erneut") {
                        Task {
                            if isAllClassesMode && !classes.isEmpty {
                                await loadBehaviorOverview()
                            } else {
                                await loadInitialData()
                            }
                        }
                    }
                    .font(.caption.bold())
                }
                .padding(.horizontal)
                .padding(.vertical, 8)
                .background(Color.red.opacity(0.12))
            }

            if isAllClassesMode {
                if isLoadingOverview && behaviorOverview == nil {
                    Spacer()
                    ProgressView("Schülerliste wird geladen…")
                    Spacer()
                } else if overviewGroups.isEmpty {
                    ContentUnavailableView(
                        "Keine Schüler*innen gefunden",
                        systemImage: "person.slash",
                        description: Text("Passen Sie die Suche oder den Rang-Filter an.")
                    )
                } else {
                    List {
                        ForEach(overviewGroups) { group in
                            Section {
                                ForEach(group.pupils) { overviewPupil in
                                    overviewPupilRow(for: overviewPupil)
                                        .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
                                        .listRowBackground(Color(red: 0.06, green: 0.08, blue: 0.13))
                                }
                            } header: {
                                let count = group.pupils.count
                                Text("Klasse \(group.className) · \(count) \(count == 1 ? "Schüler*in" : "Schüler*innen")")
                                    .font(.caption.weight(.bold))
                                    .textCase(nil)
                            }
                        }
                    }
                    .listStyle(.insetGrouped)
                    .scrollContentBackground(.hidden)
                    .background(Color(red: 0.03, green: 0.04, blue: 0.07))
                    .refreshable {
                        await refreshFromServer()
                    }
                }
            } else if isLoading && pupils.isEmpty {
                Spacer()
                ProgressView("Schülerliste wird geladen…")
                Spacer()
            } else if filteredPupils.isEmpty {
                ContentUnavailableView {
                    Label("Keine Schüler*innen gefunden", systemImage: "person.slash")
                } description: {
                    Text("Passen Sie die Suche oder den Rang-Filter an.")
                } actions: {
                    if !searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Button("Alle Klassen durchsuchen") {
                            Haptics.impact(.light)
                            enterAllClassesMode()
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }
            } else {
                List {
                    Section {
                        ForEach(filteredPupils) { pupil in
                            let isSelected = selectedPupilIds.contains(pupil.id)
                            pupilRow(for: pupil)
                                .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
                                .listRowBackground(
                                    isSelectionMode && isSelected
                                        ? Color.blue.opacity(0.16)
                                        : Color(red: 0.06, green: 0.08, blue: 0.13)
                                )
                        }
                    } header: {
                        HStack {
                            Text("Klasse \(currentClass?.name ?? "") · \(filteredPupils.count) Schüler*innen")
                                .font(.caption.weight(.bold))
                            Spacer()
                            if isSelectionMode {
                                let selectableIds = AbsenceEvaluator.selectWholeClassPresentIds(
                                    filteredPupilIds: filteredPupils.map(\.id),
                                    activeAbsenceIds: Set(activeAbsenceByPupilId.keys),
                                    maxBulkSelection: Self.maxBulkSelection
                                )
                                let allSelected = !selectableIds.isEmpty && selectableIds.allSatisfy { selectedPupilIds.contains($0) }
                                Button(allSelected ? "Auswahl leeren" : "Alle auswählen") {
                                    Haptics.impact(.light)
                                    if allSelected {
                                        selectedPupilIds.removeAll()
                                        wholeClassSelectionActive = false
                                    } else {
                                        selectedPupilIds = Set(selectableIds)
                                        wholeClassSelectionActive = true
                                    }
                                }
                                .font(.caption.weight(.bold))
                                .foregroundStyle(.blue)
                                .textCase(nil)
                            } else {
                                Text("Zähler links · Aktion rechts")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                .listStyle(.insetGrouped)
                .scrollContentBackground(.hidden)
                .background(Color(red: 0.03, green: 0.04, blue: 0.07))
                .refreshable {
                    if let cid = selectedClassId {
                        await loadClassDetails(classId: cid)
                    }
                }
            }
        }
        .background(Color(red: 0.03, green: 0.04, blue: 0.07))
        .navigationTitle("Schulalltag")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $searchQuery, prompt: "Schüler*in suchen…")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                if !isReadOnly && !isAllClassesMode && !pupils.isEmpty {
                    Button {
                        Haptics.impact(.light)
                        if isSelectionMode {
                            exitSelectionMode()
                        } else {
                            isSelectionMode = true
                            selectedPupilIds.removeAll()
                        }
                    } label: {
                        Text(isSelectionMode ? "Fertig" : "Auswahl")
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 5)
                            .background(
                                isSelectionMode ? Color.blue : Color.white.opacity(0.12),
                                in: Capsule()
                            )
                            .foregroundStyle(.white)
                    }
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if isSelectionMode {
                bulkActionBar
            } else if let batch = undoBatch {
                undoBanner(for: batch)
            }
        }
        .sheet(item: $pendingAction) { action in
            ActionConfirmSheet(
                action: action,
                classId: action.pupil.classId,
                behaviorTags: behaviorTags,
                onSuccess: {
                    Task {
                        if isAllClassesMode {
                            await loadBehaviorOverview()
                        } else if let cid = selectedClassId {
                            await loadClassDetails(classId: cid)
                        }
                    }
                }
            )
            .environmentObject(api)
        }
        .sheet(item: $pendingBulkCardType) { bulkKind in
            if let cid = selectedClassId {
                let targets = pupils
                    .filter { selectedPupilIds.contains($0.id) }
                    .prefix(Self.maxBulkSelection)
                BulkCardConfirmSheet(
                    cardKind: bulkKind,
                    selectedPupils: Array(targets),
                    classId: cid,
                    behaviorTags: behaviorTags,
                    onSuccess: { createdIds in
                        exitSelectionMode()
                        if !createdIds.isEmpty {
                            showUndoBanner(
                                BulkUndoBatch(
                                    cardIds: createdIds,
                                    cardType: bulkKind.rawValue,
                                    count: createdIds.count
                                )
                            )
                        }
                        Task { await loadClassDetails(classId: cid) }
                    }
                )
                .environmentObject(api)
            }
        }
        .sheet(item: $selectedPupilHistory) { pupil in
            let sheetReadOnly = isReadOnly || selectedPupilHistoryReadOnly
            PupilHistorySheet(
                pupil: pupil,
                cards: isAllClassesMode ? [] : classCards.filter { $0.pupil_id == pupil.id && $0.card_type != "cooldown" },
                timeouts: isAllClassesMode ? [] : classTimeouts.filter { $0.pupil_id == pupil.id },
                isReadOnly: sheetReadOnly,
                behaviorTags: behaviorTags,
                reloadTick: historyReloadTick,
                onRevokeCard: { cardId in
                    guard !sheetReadOnly else { return }
                    Task {
                        try? await api.revokeCard(cardId: cardId, pupilName: pupil.fullName)
                        Haptics.notify(.success)
                        historyReloadTick += 1
                        if isAllClassesMode {
                            await loadBehaviorOverview()
                        } else if let cid = selectedClassId {
                            await loadClassDetails(classId: cid)
                        }
                    }
                },
                onUpdateCardNote: { cardId, note, tagId in
                    guard !sheetReadOnly else { return }
                    Task {
                        do {
                            try await api.updateCardNote(
                                cardId: cardId,
                                note: note,
                                tagId: tagId,
                                updateTag: true,
                                pupilName: pupil.fullName
                            )
                            Haptics.notify(.success)
                            historyReloadTick += 1
                            if isAllClassesMode {
                                await loadBehaviorOverview()
                            } else if let cid = selectedClassId {
                                await loadClassDetails(classId: cid)
                            }
                        } catch {
                            Haptics.notify(.error)
                            errorMessage = error.localizedDescription
                        }
                    }
                },
                onDeleteTimeout: { timeoutId in
                    guard !sheetReadOnly else { return }
                    Task {
                        do {
                            try await api.deleteTimeout(id: timeoutId, pupilName: pupil.fullName)
                            Haptics.notify(.success)
                            historyReloadTick += 1
                            if isAllClassesMode {
                                await loadBehaviorOverview()
                            } else if let cid = selectedClassId {
                                await loadClassDetails(classId: cid)
                            }
                        } catch {
                            Haptics.notify(.error)
                            errorMessage = error.localizedDescription
                        }
                    }
                }
            )
            .environmentObject(api)
        }
        .onReceive(api.outbox.$lastFlushedAt.dropFirst()) { _ in
            if isAllClassesMode {
                Task { await loadBehaviorOverview() }
            } else if let cid = selectedClassId {
                Task { await loadClassDetails(classId: cid) }
            }
        }
        .task {
            await loadInitialData()
        }
        .task(id: refreshTick) {
            guard refreshTick > lastHandledRefreshTick else { return }
            lastHandledRefreshTick = refreshTick
            await refreshFromServer()
        }
        .task(id: classAbsences.isEmpty) {
            // Re-evaluate active absence windows every 60s while visible.
            guard !classAbsences.isEmpty else { return }
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 60_000_000_000)
                guard !Task.isCancelled else { break }
                absenceClockTick = Date()
            }
        }
        .onChange(of: selectedClassId) { _, newId in
            // Switching classes always clears active multi-select, hide-absent toggle,
            // and stale absence records so teachers never see stale class state.
            onSelectedClassChanged(newId)
            exitSelectionMode()
            hideAbsent = false
            classAbsences = []
            absencesStatus = newId != nil ? .loading : .idle
            if let suppressedId = suppressedClassChangeId, suppressedId == newId {
                suppressedClassChangeId = nil
                return
            }
            suppressedClassChangeId = nil
            if let cid = newId {
                Task { await loadClassDetails(classId: cid) }
            }
        }
    }

    // MARK: - Subviews

    private var headerBar: some View {
        VStack(spacing: 10) {
            // Current Lesson Banner
            if let lesson = timetable?.currentLesson {
                HStack(spacing: 10) {
                    Image(systemName: "bell.badge.fill")
                        .foregroundStyle(.blue)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(lesson.period). Stunde · Klasse \(lesson.className) · \(lesson.subjectCode)")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.white)
                        if let pInfo = timetable?.periodInfo {
                            Text("\(pInfo.start)–\(pInfo.end) Uhr\(lesson.room != nil ? " · Raum \(lesson.room!)" : "")")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    if isAllClassesMode || selectedClassId != lesson.classId {
                        Button("Zur Stunde") {
                            selectSingleClass(lesson.classId)
                        }
                        .font(.caption.weight(.bold))
                        .buttonStyle(.borderedProminent)
                        .controlSize(.mini)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color.blue.opacity(0.15), in: RoundedRectangle(cornerRadius: 12))
                .overlay(
                    RoundedRectangle(cornerRadius: 12)
                        .stroke(Color.blue.opacity(0.35), lineWidth: 1)
                )
            }

            // Class Picker & Rank Filters
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    Menu {
                        Button {
                            enterAllClassesMode()
                        } label: {
                            HStack {
                                Text("Alle Klassen")
                                if isAllClassesMode {
                                    Image(systemName: "checkmark")
                                }
                            }
                        }

                        if !classes.isEmpty {
                            Divider()
                        }

                        ForEach(classes) { cls in
                            Button {
                                selectSingleClass(cls.id)
                            } label: {
                                HStack {
                                    Text("Klasse \(cls.name)")
                                    if !isAllClassesMode && cls.id == selectedClassId {
                                        Image(systemName: "checkmark")
                                    }
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "graduationcap.fill")
                            Text(isAllClassesMode ? "Alle Klassen" : "Klasse \(currentClass?.name ?? "–")")
                                .fontWeight(.bold)
                            Image(systemName: "chevron.down")
                                .font(.caption2)
                        }
                        .font(.subheadline)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(
                            isAllClassesMode
                                ? Color(red: 0.30, green: 0.56, blue: 1.0)
                                : Color.blue.opacity(0.22),
                            in: Capsule()
                        )
                        .foregroundStyle(
                            isAllClassesMode
                                ? Color(red: 0.0, green: 0.16, blue: 0.36)
                                : Color.white
                        )
                    }

                    Divider().frame(height: 20)

                    rankFilterChip(title: "Alle", rank: nil)
                    rankFilterChip(title: "Meister", rank: .meister)
                    rankFilterChip(title: "Geselle", rank: .geselle)
                    rankFilterChip(title: "Lehrling", rank: .lehrling)

                    if !isAllClassesMode {
                        if absentPupilCount > 0 {
                            hideAbsentChip
                        } else if absencesStatus == .disconnected || absencesStatus == .unavailable {
                            absencesUnavailableChip
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Color(red: 0.05, green: 0.07, blue: 0.12))
    }

    private func rankFilterChip(title: String, rank: AssessmentRank?) -> some View {
        let isSelected = selectedRankFilter == rank
        return Button {
            Haptics.impact(.light)
            selectedRankFilter = isSelected ? nil : rank
        } label: {
            HStack(spacing: 5) {
                if let rank = rank {
                    Circle()
                        .fill(rank.color)
                        .frame(width: 7, height: 7)
                }
                Text(title)
                    .font(.caption.weight(.semibold))
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 6)
            .background(isSelected ? Color.white.opacity(0.18) : Color.white.opacity(0.06), in: Capsule())
            .foregroundStyle(isSelected ? .white : .secondary)
        }
    }

    private var hideAbsentChip: some View {
        Button {
            Haptics.impact(.light)
            hideAbsent.toggle()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "calendar.badge.exclamationmark")
                    .font(.caption2.weight(.semibold))
                Text("\(absentPupilCount) abwesend · \(hideAbsent ? "Anzeigen" : "Ausblenden")")
                    .font(.caption.weight(.semibold))
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 6)
            .background(hideAbsent ? Color.white.opacity(0.18) : Color.clear, in: Capsule())
            .overlay(
                Capsule()
                    .stroke(Color.white.opacity(hideAbsent ? 0.35 : 0.22), lineWidth: 1)
            )
            .foregroundStyle(hideAbsent ? .white : .secondary)
        }
    }

    private var absencesUnavailableChip: some View {
        HStack(spacing: 5) {
            Image(systemName: "calendar.badge.exclamationmark")
                .font(.caption2)
            Text("Abwesenheiten nicht verfügbar")
                .font(.caption2.weight(.medium))
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Color.white.opacity(0.05), in: Capsule())
        .overlay(
            Capsule()
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
        .foregroundStyle(.secondary)
    }

    private func absenceBadge(for absence: ActivePupilAbsence) -> some View {
        HStack(spacing: 4) {
            Image(systemName: "calendar.badge.exclamationmark")
                .font(.system(size: 9, weight: .semibold))
            Text(absence.pillLabel)
                .font(.caption2.weight(.semibold))
                .lineLimit(1)
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(Color.white.opacity(0.12), in: Capsule())
        .foregroundStyle(Color.white.opacity(0.82))
    }

    @ViewBuilder
    private func pupilRow(for pupil: PupilWithData) -> some View {
        let rank = pupil.effectiveRank(forSubject: displayedSubjectCode)
        let summary = rowSummaries[pupil.id] ?? .empty
        let activeAbsence = activeAbsenceByPupilId[pupil.id]
        let isSelected = selectedPupilIds.contains(pupil.id)
        let shouldDim = activeAbsence != nil && !(isSelectionMode && isSelected)

        if isSelectionMode {
            Button {
                togglePupilSelection(pupil.id)
            } label: {
                HStack(spacing: 10) {
                    ZStack {
                        Circle()
                            .fill(isSelected ? Color.blue : Color.clear)
                            .frame(width: 22, height: 22)
                            .overlay(
                                Circle()
                                    .stroke(isSelected ? Color.blue : Color.white.opacity(0.35), lineWidth: 1.5)
                            )
                        if isSelected {
                            Image(systemName: "checkmark")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(.white)
                        }
                    }

                    RoundedRectangle(cornerRadius: 4)
                        .fill(rank.color)
                        .frame(width: 5, height: 36)

                    VStack(alignment: .leading, spacing: 3) {
                        Text(pupil.fullName)
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        HStack(spacing: 6) {
                            Text(rank.rawValue)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(rank.color)
                            if let absence = activeAbsence {
                                absenceBadge(for: absence)
                            }
                        }
                    }

                    Spacer(minLength: 4)
                    countersBlock(
                        green: summary.greenCount,
                        yellow: summary.yellowCount,
                        red: summary.redCount,
                        timeout: summary.timeoutCount,
                        cooldown: summary.cooldownCount
                    )
                }
                .padding(.vertical, 4)
                .opacity(shouldDim ? 0.6 : 1.0)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        } else {
            ViewThatFits(in: .horizontal) {
                // Wide layout (iPad / Landscape)
                HStack(spacing: 10) {
                    pupilNameTile(pupil: pupil, rank: rank, activeIncident: summary.activeIncident, activeAbsence: activeAbsence)
                    Spacer(minLength: 4)
                    countersBlock(
                        green: summary.greenCount,
                        yellow: summary.yellowCount,
                        red: summary.redCount,
                        timeout: summary.timeoutCount,
                        cooldown: summary.cooldownCount
                    )
                    actionButtonsBlock(for: pupil, activeIncident: summary.activeIncident)
                }

                // Compact layout (iPhone Portrait)
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        pupilNameTile(pupil: pupil, rank: rank, activeIncident: summary.activeIncident, activeAbsence: activeAbsence)
                        Spacer()
                        countersBlock(
                            green: summary.greenCount,
                            yellow: summary.yellowCount,
                            red: summary.redCount,
                            timeout: summary.timeoutCount,
                            cooldown: summary.cooldownCount
                        )
                    }
                    HStack {
                        Spacer()
                        actionButtonsBlock(for: pupil, activeIncident: summary.activeIncident)
                    }
                }
            }
            .padding(.vertical, 4)
            .opacity(shouldDim ? 0.6 : 1.0)
        }
    }

    private func overviewPupilRow(for overviewPupil: BehaviorOverviewPupil) -> some View {
        let rank = overviewPupil.rank.flatMap(AssessmentRank.init(rawValue:)) ?? .ausstehend
        let mappedPupil = PupilWithData(overviewPupil: overviewPupil)
        let rowCanRecord = !isReadOnly && overviewPupil.canRecord

        return ViewThatFits(in: .horizontal) {
            // Wide layout (iPad / Landscape)
            HStack(spacing: 10) {
                overviewPupilNameTile(
                    overviewPupil: overviewPupil,
                    mappedPupil: mappedPupil,
                    rank: rank,
                    rowCanRecord: rowCanRecord
                )
                Spacer(minLength: 4)
                countersBlock(
                    green: overviewPupil.counts.green,
                    yellow: overviewPupil.counts.yellow,
                    red: overviewPupil.counts.red,
                    timeout: overviewPupil.counts.timeout,
                    cooldown: overviewPupil.counts.cooldown
                )
                if rowCanRecord {
                    actionButtonsBlock(
                        for: mappedPupil,
                        hasActiveIncident: overviewPupil.activeIncident != nil,
                        disabledAll: false
                    )
                }
            }

            // Compact layout (iPhone Portrait)
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    overviewPupilNameTile(
                        overviewPupil: overviewPupil,
                        mappedPupil: mappedPupil,
                        rank: rank,
                        rowCanRecord: rowCanRecord
                    )
                    Spacer()
                    countersBlock(
                        green: overviewPupil.counts.green,
                        yellow: overviewPupil.counts.yellow,
                        red: overviewPupil.counts.red,
                        timeout: overviewPupil.counts.timeout,
                        cooldown: overviewPupil.counts.cooldown
                    )
                }
                if rowCanRecord {
                    HStack {
                        Spacer()
                        actionButtonsBlock(
                            for: mappedPupil,
                            hasActiveIncident: overviewPupil.activeIncident != nil,
                            disabledAll: false
                        )
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func overviewPupilNameTile(
        overviewPupil: BehaviorOverviewPupil,
        mappedPupil: PupilWithData,
        rank: AssessmentRank,
        rowCanRecord: Bool
    ) -> some View {
        Button {
            selectedPupilHistoryReadOnly = !rowCanRecord
            selectedPupilHistory = mappedPupil
        } label: {
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 4)
                    .fill(rank.color)
                    .frame(width: 5, height: 36)

                VStack(alignment: .leading, spacing: 3) {
                    Text(overviewPupil.fullName)
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(.white)
                        .lineLimit(1)

                    HStack(spacing: 6) {
                        Text(rank.rawValue)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(rank.color)

                        Text(overviewPupil.className)
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 1)
                            .background(Color.white.opacity(0.12), in: Capsule())
                            .foregroundStyle(Color.white.opacity(0.78))

                        if let active = overviewPupil.activeIncident {
                            Text(active.isCooldown ? "❄️ Im Cool-Down" : "⏱️ Im Time-Out")
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1)
                                .background((active.isCooldown ? Color.cyan : Color.orange).opacity(0.2), in: Capsule())
                                .foregroundStyle(active.isCooldown ? .cyan : .orange)
                        }
                    }
                }
            }
        }
        .buttonStyle(.plain)
    }

    private func enterAllClassesMode() {
        isAllClassesMode = true
        exitSelectionMode()
        hideAbsent = false
        classAbsences = []
        absencesStatus = .idle
        onSelectedClassChanged(nil)
        Task { await loadBehaviorOverview() }
    }

    private func selectSingleClass(_ classId: Int) {
        let wasAllClasses = isAllClassesMode
        isAllClassesMode = false
        if selectedClassId == classId {
            if wasAllClasses {
                onSelectedClassChanged(classId)
                exitSelectionMode()
                hideAbsent = false
                classAbsences = []
                absencesStatus = .loading
                Task { await loadClassDetails(classId: classId) }
            }
        } else {
            selectedClassId = classId
        }
    }

    private func togglePupilSelection(_ pupilId: Int) {
        if selectedPupilIds.contains(pupilId) {
            Haptics.impact(.light)
            selectedPupilIds.remove(pupilId)
        } else if selectedPupilIds.count < Self.maxBulkSelection {
            Haptics.impact(.light)
            selectedPupilIds.insert(pupilId)
        } else {
            Haptics.notify(.warning)
        }
    }

    private func exitSelectionMode() {
        isSelectionMode = false
        selectedPupilIds.removeAll()
        wholeClassSelectionActive = false
    }

    private func showUndoBanner(_ batch: BulkUndoBatch) {
        undoDismissTask?.cancel()
        undoBatch = batch
        undoDismissTask = Task {
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            guard !Task.isCancelled else { return }
            undoBatch = nil
        }
    }

    private var bulkActionBar: some View {
        VStack(spacing: 10) {
            HStack {
                Text(
                    selectedPupilIds.count >= 50
                        ? "\(selectedPupilIds.count) / \(Self.maxBulkSelection) ausgewählt"
                        : "\(selectedPupilIds.count) ausgewählt"
                )
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.white)

                Spacer()

                if !selectedPupilIds.isEmpty {
                    Button("Auswahl leeren") {
                        Haptics.impact(.light)
                        selectedPupilIds.removeAll()
                        wholeClassSelectionActive = false
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                }

                Button("Abbrechen") {
                    Haptics.impact(.light)
                    exitSelectionMode()
                }
                .font(.caption.weight(.bold))
                .foregroundStyle(.blue)
            }

            if !skippedAbsentIds.isEmpty {
                HStack(spacing: 8) {
                    Text(
                        skippedAbsentIds.count == 1
                            ? "1 abwesend übersprungen"
                            : "\(skippedAbsentIds.count) abwesende übersprungen"
                    )
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(Color.white.opacity(0.78))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(Color.white.opacity(0.10), in: Capsule())

                    Spacer()

                    Button("Abwesende einschließen") {
                        Haptics.impact(.light)
                        selectedPupilIds = AbsenceEvaluator.includeAbsentIds(
                            currentSelected: selectedPupilIds,
                            skippedAbsentIds: skippedAbsentIds,
                            maxBulkSelection: Self.maxBulkSelection
                        )
                        if hideAbsent {
                            hideAbsent = false
                        }
                    }
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.blue)
                }
            }

            if selectedAbsentCount > 0 {
                HStack(spacing: 6) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.caption2)
                        .foregroundStyle(Color(red: 0.98, green: 0.75, blue: 0.14))
                    Text(
                        selectedAbsentCount == 1
                            ? "1 abwesende*r Schüler*in eingeschlossen"
                            : "\(selectedAbsentCount) abwesende Schüler*innen eingeschlossen"
                    )
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(Color(red: 0.98, green: 0.75, blue: 0.14))
                    Spacer()
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Color.orange.opacity(0.16), in: RoundedRectangle(cornerRadius: 10))
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(Color.orange.opacity(0.45), lineWidth: 1)
                )
            }

            HStack(spacing: 10) {
                Button {
                    Haptics.impact(.medium)
                    pendingBulkCardType = .green
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "hand.thumbsup.fill")
                        Text("Grüne Karte")
                            .fontWeight(.bold)
                    }
                    .font(.subheadline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                    .background(
                        selectedPupilIds.isEmpty ? Color.green.opacity(0.25) : Color.green,
                        in: Capsule()
                    )
                    .foregroundStyle(selectedPupilIds.isEmpty ? Color.white.opacity(0.5) : Color.black)
                }
                .disabled(selectedPupilIds.isEmpty)

                Button {
                    Haptics.impact(.medium)
                    pendingBulkCardType = .yellow
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill")
                        Text("Gelbe Karte")
                            .fontWeight(.bold)
                    }
                    .font(.subheadline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                    .background(
                        selectedPupilIds.isEmpty ? Color.yellow.opacity(0.25) : Color.yellow,
                        in: Capsule()
                    )
                    .foregroundStyle(selectedPupilIds.isEmpty ? Color.white.opacity(0.5) : Color.black)
                }
                .disabled(selectedPupilIds.isEmpty)
            }
        }
        .padding(14)
        .background(Color(red: 0.09, green: 0.12, blue: 0.20), in: RoundedRectangle(cornerRadius: 16))
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(Color.white.opacity(0.14), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.45), radius: 12, y: 4)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }

    private func undoBanner(for batch: BulkUndoBatch) -> some View {
        HStack(spacing: 10) {
            Circle()
                .fill(batch.cardType == "green" ? Color.green : Color.yellow)
                .frame(width: 10, height: 10)
            Text(
                "\(batch.count) \(batch.cardType == "green" ? "Grüne" : "Gelbe") \(batch.count == 1 ? "Karte" : "Karten") vergeben"
            )
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            Spacer()
            Button {
                guard !isUndoingBulk else { return }
                isUndoingBulk = true
                undoDismissTask?.cancel()
                Task {
                    defer { isUndoingBulk = false }
                    do {
                        try await api.revokeBulkCards(cardIds: batch.cardIds)
                        Haptics.notify(.success)
                        undoBatch = nil
                        if let cid = selectedClassId {
                            await loadClassDetails(classId: cid)
                        }
                    } catch {
                        Haptics.notify(.error)
                        errorMessage = error.localizedDescription
                    }
                }
            } label: {
                Text(isUndoingBulk ? "…" : "Rückgängig")
                    .font(.caption.weight(.bold))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(Color.blue.opacity(0.25), in: Capsule())
                    .foregroundStyle(.blue)
            }
            .disabled(isUndoingBulk)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(Color(red: 0.09, green: 0.12, blue: 0.20), in: RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(Color.white.opacity(0.14), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.45), radius: 10, y: 4)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }

    private func pupilNameContent(
        pupil: PupilWithData,
        rank: AssessmentRank,
        activeIncident: TimeoutIncident?,
        activeAbsence: ActivePupilAbsence?
    ) -> some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 4)
                .fill(rank.color)
                .frame(width: 5, height: 36)

            VStack(alignment: .leading, spacing: 3) {
                Text(pupil.fullName)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                    .lineLimit(1)

                HStack(spacing: 6) {
                    Text(rank.rawValue)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(rank.color)

                    if let absence = activeAbsence {
                        absenceBadge(for: absence)
                    }

                    if let active = activeIncident {
                        Text(active.isCooldown ? "❄️ Im Cool-Down" : "⏱️ Im Time-Out")
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background((active.isCooldown ? Color.cyan : Color.orange).opacity(0.2), in: Capsule())
                            .foregroundStyle(active.isCooldown ? .cyan : .orange)
                    }
                }
            }
        }
    }

    private func pupilNameTile(
        pupil: PupilWithData,
        rank: AssessmentRank,
        activeIncident: TimeoutIncident?,
        activeAbsence: ActivePupilAbsence?
    ) -> some View {
        Button {
            selectedPupilHistoryReadOnly = isReadOnly
            selectedPupilHistory = pupil
        } label: {
            pupilNameContent(
                pupil: pupil,
                rank: rank,
                activeIncident: activeIncident,
                activeAbsence: activeAbsence
            )
        }
        .buttonStyle(.plain)
    }


    /// Compact 5-counter block directly left of the 5 action buttons (🟢 🟡 🔴 ⏱️ ❄️)
    private func countersBlock(green: Int, yellow: Int, red: Int, timeout: Int, cooldown: Int) -> some View {
        HStack(spacing: 4) {
            counterPill(count: green, color: .green, icon: nil)
            counterPill(count: yellow, color: .yellow, icon: nil)
            counterPill(count: red, color: .red, icon: nil)
            counterPill(count: timeout, color: .orange, icon: "clock.fill")
            counterPill(count: cooldown, color: .cyan, icon: "snowflake")
        }
        .padding(4)
        .background(Color.black.opacity(0.35), in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(Color.white.opacity(0.07), lineWidth: 1)
        )
    }

    private func counterPill(count: Int, color: Color, icon: String?) -> some View {
        HStack(spacing: 3) {
            if let icon = icon {
                Image(systemName: icon)
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(count > 0 ? color : .secondary.opacity(0.5))
            } else {
                Circle()
                    .fill(count > 0 ? color : Color.gray.opacity(0.35))
                    .frame(width: 6, height: 6)
            }
            Text("\(count)")
                .font(.caption2.weight(.bold))
                .foregroundStyle(count > 0 ? color : .secondary.opacity(0.6))
        }
        .frame(minWidth: 28, minHeight: 26)
        .padding(.horizontal, 4)
        .background(
            count > 0 ? color.opacity(0.16) : Color.white.opacity(0.03),
            in: RoundedRectangle(cornerRadius: 7)
        )
    }

    private func actionButtonsBlock(for pupil: PupilWithData, activeIncident: TimeoutIncident?) -> some View {
        actionButtonsBlock(
            for: pupil,
            hasActiveIncident: activeIncident != nil,
            disabledAll: isReadOnly
        )
    }

    private func actionButtonsBlock(
        for pupil: PupilWithData,
        hasActiveIncident: Bool,
        disabledAll: Bool
    ) -> some View {
        HStack(spacing: 6) {
            cardActionButton(
                title: "Grün",
                color: .green,
                icon: "hand.thumbsup.fill",
                disabled: disabledAll
            ) {
                guard !disabledAll else { return }
                Haptics.impact(.light)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .green)
            }

            cardActionButton(
                title: "Gelb",
                color: .yellow,
                icon: "exclamationmark.triangle.fill",
                disabled: disabledAll
            ) {
                guard !disabledAll else { return }
                Haptics.impact(.medium)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .yellow)
            }

            cardActionButton(
                title: "Rot",
                color: .red,
                icon: "octagon.fill",
                disabled: disabledAll
            ) {
                guard !disabledAll else { return }
                Haptics.impact(.heavy)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .red)
            }

            cardActionButton(
                title: "Time-Out",
                color: .orange,
                icon: "clock.arrow.circlepath",
                disabled: disabledAll || hasActiveIncident
            ) {
                guard !disabledAll else { return }
                Haptics.impact(.medium)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .timeout)
            }

            cardActionButton(
                title: "Cool-Down",
                color: .cyan,
                icon: "snowflake",
                disabled: disabledAll || hasActiveIncident
            ) {
                guard !disabledAll else { return }
                Haptics.impact(.light)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .cooldown)
            }
        }
    }

    private func cardActionButton(
        title: String,
        color: Color,
        icon: String,
        disabled: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(spacing: 2) {
                Image(systemName: icon)
                    .font(.system(size: 13, weight: .bold))
                Text(title)
                    .font(.system(size: 9, weight: .bold))
                    .lineLimit(1)
            }
            .frame(width: 48, height: 38)
            .background(color.opacity(disabled ? 0.06 : 0.18), in: RoundedRectangle(cornerRadius: 10))
            .foregroundStyle(disabled ? .gray : color)
            .overlay(
                RoundedRectangle(cornerRadius: 10)
                    .stroke(color.opacity(disabled ? 0.1 : 0.35), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .disabled(disabled)
    }

    // MARK: - Data Loading

    private func loadInitialData() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        do {
            let wave1 = try await SchulalltagLoader.loadWave1(
                api: api,
                currentSelectedClassId: selectedClassId
            )

            self.classes = wave1.classes
            self.timetable = wave1.timetable
            if let tags = wave1.behaviorTags {
                self.behaviorTags = tags
            }
            if let active = wave1.activeTimeouts {
                onActiveCountChanged(active.count)
            }

            let previousSelection = selectedClassId
            if wave1.nextSelectedClassId != previousSelection {
                suppressedClassChangeId = wave1.nextSelectedClassId
                self.selectedClassId = wave1.nextSelectedClassId
            }

            // Wave 2: load school-wide overview or class-scoped details directly without repeating getActiveTimeouts().
            if isAllClassesMode {
                await loadBehaviorOverview(includeActiveTimeouts: false)
            } else if let cid = wave1.nextSelectedClassId {
                await loadClassDetails(classId: cid, includeActiveTimeouts: false)
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadBehaviorOverview(includeActiveTimeouts: Bool = true) async {
        isLoadingOverview = true
        errorMessage = nil
        defer { isLoadingOverview = false }

        do {
            let result = try await SchulalltagLoader.loadBehaviorOverview(
                api: api,
                includeActiveTimeouts: includeActiveTimeouts
            )
            if self.isAllClassesMode {
                self.behaviorOverview = result.overview
            }
            if let active = result.activeTimeouts {
                onActiveCountChanged(active.count)
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadClassDetails(classId: Int, includeActiveTimeouts: Bool = true) async {
        do {
            let details = try await SchulalltagLoader.loadClassDetails(
                api: api,
                classId: classId,
                includeActiveTimeouts: includeActiveTimeouts
            )
            if self.selectedClassId == classId {
                self.pupils = details.pupils
                self.classCards = details.cards
                self.classTimeouts = details.timeouts
                self.rowSummaries = buildRowSummaries(cards: details.cards, timeouts: details.timeouts)
                self.classAbsences = details.absences
                self.absencesStatus = details.absencesStatus
                self.absenceClockTick = Date()
            }
            if let active = details.activeTimeouts {
                onActiveCountChanged(active.count)
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Executes a single periodic refresh wave for Schulalltag without duplicating
    /// `getActiveTimeouts()` inside the class-details reload.
    @MainActor
    static func performServerRefresh(
        selectedClassId: Int?,
        fetchTimetable: @escaping @MainActor () async -> TimetableResponse?,
        fetchActiveTimeouts: @escaping @MainActor () async -> [TimeoutIncident]?,
        loadClassDetailsWithoutActiveTimeouts: @escaping @MainActor (Int) async -> Void,
        onTimetableLoaded: (TimetableResponse) -> Void,
        onActiveCountChanged: (Int) -> Void
    ) async {
        async let timetableReq = fetchTimetable()
        async let activeReq = fetchActiveTimeouts()
        if let cid = selectedClassId {
            async let detailsReq: Void = loadClassDetailsWithoutActiveTimeouts(cid)
            let (loadedTimetable, activeTimeouts, _) = await (timetableReq, activeReq, detailsReq)
            if let loadedTimetable {
                onTimetableLoaded(loadedTimetable)
            }
            if let active = activeTimeouts {
                onActiveCountChanged(active.count)
            }
        } else {
            let (loadedTimetable, activeTimeouts) = await (timetableReq, activeReq)
            if let loadedTimetable {
                onTimetableLoaded(loadedTimetable)
            }
            if let active = activeTimeouts {
                onActiveCountChanged(active.count)
            }
        }
    }

    /// Refresh the timetable, the Lernwerkstatt badge and the open class without
    /// showing the full-screen loading state.
    private func refreshFromServer() async {
        if isAllClassesMode {
            async let timetableReq = try? api.getCurrentTimetable()
            async let activeReq = try? api.getActiveTimeouts()
            var loadedOverview: BehaviorOverview?
            var overviewError: String?
            do {
                loadedOverview = try await api.getBehaviorOverview()
            } catch {
                overviewError = error.localizedDescription
            }
            let (loadedTimetable, activeTimeouts) = await (timetableReq, activeReq)
            if let loadedTimetable {
                self.timetable = loadedTimetable
            }
            if let active = activeTimeouts {
                onActiveCountChanged(active.count)
            }
            if let loadedOverview, self.isAllClassesMode {
                self.behaviorOverview = loadedOverview
                self.errorMessage = nil
            } else if let overviewError, self.isAllClassesMode {
                self.errorMessage = overviewError
            }
            return
        }

        await Self.performServerRefresh(
            selectedClassId: selectedClassId,
            fetchTimetable: { try? await api.getCurrentTimetable() },
            fetchActiveTimeouts: { try? await api.getActiveTimeouts() },
            loadClassDetailsWithoutActiveTimeouts: { cid in
                await loadClassDetails(classId: cid, includeActiveTimeouts: false)
            },
            onTimetableLoaded: { loadedTimetable in
                self.timetable = loadedTimetable
            },
            onActiveCountChanged: onActiveCountChanged
        )
    }
}

// MARK: - Schulalltag Data Loader

@MainActor
protocol SchulalltagAPI: AnyObject {
    func getClasses() async throws -> [SchoolClass]
    func getCurrentTimetable(day: Int?, period: Int?) async throws -> TimetableResponse
    func getActiveTimeouts() async throws -> [TimeoutIncident]
    func getBehaviorTags(targetType: String?) async throws -> [BehaviorTag]
    func getClassPupils(classId: Int) async throws -> ClassPupilsResponse
    func getClassCards(classId: Int) async throws -> [ClassCardItem]
    func getClassTimeouts(classId: Int) async throws -> [TimeoutIncident]
    func getWebUntisAbsences(date: String, classId: Int?) async throws -> WebUntisAbsencesResponse
    func getBehaviorOverview() async throws -> BehaviorOverview
}

extension APIClient: SchulalltagAPI {}

@MainActor
enum SchulalltagLoader {
    struct Wave1Result {
        let classes: [SchoolClass]
        let timetable: TimetableResponse?
        let activeTimeouts: [TimeoutIncident]?
        let behaviorTags: [BehaviorTag]?
        let nextSelectedClassId: Int?
    }

    struct ClassDetailsResult {
        let pupils: [PupilWithData]
        let cards: [ClassCardItem]
        let timeouts: [TimeoutIncident]
        let activeTimeouts: [TimeoutIncident]?
        let absences: [WebUntisAbsenceItem]
        let absencesStatus: ClassAbsencesStatus
    }

    struct RefreshResult {
        let timetable: TimetableResponse?
        let activeTimeouts: [TimeoutIncident]?
        let classId: Int?
        let classDetails: ClassDetailsResult?
    }

    struct BehaviorOverviewResult {
        let overview: BehaviorOverview
        let activeTimeouts: [TimeoutIncident]?
    }

    static func loadBehaviorOverview(
        api: any SchulalltagAPI,
        includeActiveTimeouts: Bool = true
    ) async throws -> BehaviorOverviewResult {
        if includeActiveTimeouts {
            async let overviewReq = api.getBehaviorOverview()
            async let activeReq = try? api.getActiveTimeouts()
            let (overview, active) = try await (overviewReq, activeReq)
            return BehaviorOverviewResult(overview: overview, activeTimeouts: active)
        } else {
            let overview = try await api.getBehaviorOverview()
            return BehaviorOverviewResult(overview: overview, activeTimeouts: nil)
        }
    }

    private static func fetchAbsencesResult(
        api: any SchulalltagAPI,
        classId: Int
    ) async -> (absences: [WebUntisAbsenceItem], status: ClassAbsencesStatus) {
        do {
            let response = try await api.getWebUntisAbsences(
                date: AbsenceEvaluator.localDateKey(),
                classId: classId
            )
            return (response.absences, .loaded)
        } catch {
            let status: ClassAbsencesStatus = AbsenceEvaluator.isWebUntisNotConnectedError(error)
                ? .disconnected
                : .unavailable
            return ([], status)
        }
    }

    static func loadWave1(
        api: any SchulalltagAPI,
        currentSelectedClassId: Int?
    ) async throws -> Wave1Result {
        async let classesReq = api.getClasses()
        async let timetableReq = try? api.getCurrentTimetable(day: nil, period: nil)
        async let activeReq = try? api.getActiveTimeouts()
        async let tagsReq = try? api.getBehaviorTags(targetType: nil)

        let loadedClasses = try await classesReq
        let loadedTimetable = await timetableReq
        let activeTimeouts = await activeReq
        let loadedTags = await tagsReq

        let filteredClasses = loadedClasses.filter { $0.id != 999 }

        let nextSelectedClassId: Int?
        if let lessonClassId = loadedTimetable?.currentLesson?.classId,
           filteredClasses.contains(where: { $0.id == lessonClassId }) {
            nextSelectedClassId = lessonClassId
        } else if let current = currentSelectedClassId,
                  filteredClasses.contains(where: { $0.id == current }) {
            nextSelectedClassId = current
        } else {
            nextSelectedClassId = filteredClasses.first?.id
        }

        return Wave1Result(
            classes: filteredClasses,
            timetable: loadedTimetable,
            activeTimeouts: activeTimeouts,
            behaviorTags: loadedTags,
            nextSelectedClassId: nextSelectedClassId
        )
    }

    static func loadClassDetails(
        api: any SchulalltagAPI,
        classId: Int,
        includeActiveTimeouts: Bool = true
    ) async throws -> ClassDetailsResult {
        if includeActiveTimeouts {
            async let pupilsRes = api.getClassPupils(classId: classId)
            async let cardsRes = api.getClassCards(classId: classId)
            async let timeoutsRes = api.getClassTimeouts(classId: classId)
            async let activeRes = try? api.getActiveTimeouts()
            async let absencesRes = fetchAbsencesResult(api: api, classId: classId)

            let (pData, cData, tData, activeData, absencesData) = try await (
                pupilsRes,
                cardsRes,
                timeoutsRes,
                activeRes,
                absencesRes
            )
            return ClassDetailsResult(
                pupils: pData.pupils,
                cards: cData,
                timeouts: tData,
                activeTimeouts: activeData,
                absences: absencesData.absences,
                absencesStatus: absencesData.status
            )
        } else {
            async let pupilsRes = api.getClassPupils(classId: classId)
            async let cardsRes = api.getClassCards(classId: classId)
            async let timeoutsRes = api.getClassTimeouts(classId: classId)
            async let absencesRes = fetchAbsencesResult(api: api, classId: classId)

            let (pData, cData, tData, absencesData) = try await (pupilsRes, cardsRes, timeoutsRes, absencesRes)
            return ClassDetailsResult(
                pupils: pData.pupils,
                cards: cData,
                timeouts: tData,
                activeTimeouts: nil,
                absences: absencesData.absences,
                absencesStatus: absencesData.status
            )
        }
    }

    static func refresh(
        api: any SchulalltagAPI,
        selectedClassId: Int?
    ) async throws -> RefreshResult {
        guard let cid = selectedClassId else {
            async let timetableReq = try? api.getCurrentTimetable(day: nil, period: nil)
            async let activeReq = try? api.getActiveTimeouts()

            let (loadedTimetable, activeTimeouts) = await (timetableReq, activeReq)
            return RefreshResult(
                timetable: loadedTimetable,
                activeTimeouts: activeTimeouts,
                classId: nil,
                classDetails: nil
            )
        }

        async let timetableReq = try? api.getCurrentTimetable(day: nil, period: nil)
        async let activeReq = try? api.getActiveTimeouts()
        async let pupilsRes = api.getClassPupils(classId: cid)
        async let cardsRes = api.getClassCards(classId: cid)
        async let timeoutsRes = api.getClassTimeouts(classId: cid)
        async let absencesRes = fetchAbsencesResult(api: api, classId: cid)

        let (loadedTimetable, activeTimeouts, pData, cData, tData, absencesData) = try await (
            timetableReq,
            activeReq,
            pupilsRes,
            cardsRes,
            timeoutsRes,
            absencesRes
        )

        return RefreshResult(
            timetable: loadedTimetable,
            activeTimeouts: activeTimeouts,
            classId: cid,
            classDetails: ClassDetailsResult(
                pupils: pData.pupils,
                cards: cData,
                timeouts: tData,
                activeTimeouts: nil,
                absences: absencesData.absences,
                absencesStatus: absencesData.status
            )
        )
    }
}

// MARK: - School-Wide Behavior Tag Grid & History Chip

struct BehaviorTagGrid: View {
    let targetType: String
    let tags: [BehaviorTag]
    @Binding var selectedTagId: String?
    let accentColor: Color

    private var filteredTags: [BehaviorTag] {
        tags
            .filter { $0.targetType == targetType && $0.isActive }
            .sorted {
                if $0.sortOrder != $1.sortOrder { return $0.sortOrder < $1.sortOrder }
                return $0.label.localizedCaseInsensitiveCompare($1.label) == .orderedAscending
            }
    }

    private let columns = [
        GridItem(.flexible(), spacing: 8),
        GridItem(.flexible(), spacing: 8)
    ]

    var body: some View {
        if !filteredTags.isEmpty {
            Section("Schulweite Verhaltenstags") {
                LazyVGrid(columns: columns, alignment: .leading, spacing: 8) {
                    ForEach(filteredTags) { tag in
                        let isSelected = selectedTagId == tag.id
                        Button {
                            Haptics.impact(.light)
                            selectedTagId = isSelected ? nil : tag.id
                        } label: {
                            HStack(spacing: 6) {
                                Text(tag.label)
                                    .font(.caption.weight(.semibold))
                                    .multilineTextAlignment(.leading)
                                    .lineLimit(2)
                                Spacer(minLength: 2)
                                if isSelected {
                                    Image(systemName: "checkmark.circle.fill")
                                        .font(.caption)
                                        .foregroundStyle(accentColor)
                                }
                            }
                            .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(
                                isSelected ? accentColor.opacity(0.20) : Color.white.opacity(0.06),
                                in: RoundedRectangle(cornerRadius: 10)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(
                                        isSelected ? accentColor : Color.white.opacity(0.14),
                                        lineWidth: isSelected ? 1.5 : 1
                                    )
                            )
                            .foregroundStyle(isSelected ? .white : .primary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.vertical, 4)
            }
        }
    }
}

struct BehaviorTagChip: View {
    let label: String
    let color: Color

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "tag.fill")
                .font(.system(size: 9, weight: .bold))
            Text(label)
                .font(.caption2.weight(.bold))
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(color.opacity(0.18), in: Capsule())
        .overlay(
            Capsule()
                .stroke(color.opacity(0.4), lineWidth: 1)
        )
        .foregroundStyle(color)
    }
}

// MARK: - Action Confirmation Sheet (Card / Time-Out / Cool-Down)

private func smileLessonStatus(now: Date = Date()) -> (inActiveLesson: Bool, suggestedDate: Date, suggestedPeriod: Int) {
    let cal = Calendar.current
    let weekday = cal.component(.weekday, from: now) // 1=Sun, 2=Mon..6=Fri, 7=Sat
    let isWeekday = (2...6).contains(weekday)
    let comps = cal.dateComponents([.hour, .minute], from: now)
    let mins = (comps.hour ?? 0) * 60 + (comps.minute ?? 0)
    let windows: [(Int, Int, Int)] = [
        (1, 7 * 60 + 45, 8 * 60 + 35),
        (2, 8 * 60 + 40, 9 * 60 + 30),
        (3, 9 * 60 + 35, 10 * 60 + 25),
        (4, 10 * 60 + 40, 11 * 60 + 30),
        (5, 11 * 60 + 35, 12 * 60 + 25),
        (6, 12 * 60 + 30, 13 * 60 + 20),
        (7, 13 * 60 + 25, 14 * 60 + 15),
        (8, 14 * 60 + 20, 15 * 60 + 10),
        (9, 15 * 60 + 15, 16 * 60 + 5),
        (10, 16 * 60 + 10, 17 * 60 + 0),
    ]
    if isWeekday {
        if let active = windows.first(where: { mins >= $0.1 && mins <= $0.2 }) {
            return (true, now, active.0)
        }
        if let completed = windows.last(where: { mins > $0.2 }) {
            return (false, now, completed.0)
        }
    }
    let deltaDays: Int = weekday == 1 ? -2 : (weekday == 7 ? -1 : (weekday == 2 ? -3 : -1))
    let prevDate = cal.date(byAdding: .day, value: deltaDays, to: now) ?? now
    return (false, prevDate, 6)
}

struct ActionConfirmSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let action: SchulalltagView.PendingPupilAction
    let classId: Int
    let behaviorTags: [BehaviorTag]
    let onSuccess: () -> Void

    @State private var selectedTagId: String? = nil
    @State private var note = ""
    @State private var isRetroactive = false
    @State private var retroactiveDate = Date()
    @State private var retroactivePeriod = 1
    @State private var outsideLesson = false
    @State private var isSubmitting = false
    @State private var errorMessage: String?

    private var isCard: Bool {
        action.kind == .green || action.kind == .yellow || action.kind == .red
    }

    private var requiresTagOrNote: Bool {
        action.kind == .timeout || isCard
    }

    private var hasReason: Bool {
        if isCard {
            return !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        return selectedTagId != nil || !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var noteSectionTitle: String {
        switch action.kind {
        case .timeout:
            return selectedTagId == nil
                ? "Arbeitsauftrag / Notiz (Pflichtfeld ohne Tag)"
                : "Arbeitsauftrag / Notiz (optional)"
        case .green, .yellow, .red:
            return "Begründung / Freitext-Notiz (Pflichtfeld)"
        default:
            return "Notiz / Begründung (optional)"
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 12) {
                        Circle()
                            .fill(action.kind.accentColor.opacity(0.2))
                            .frame(width: 44, height: 44)
                            .overlay(
                                Image(systemName: "person.fill")
                                    .foregroundStyle(action.kind.accentColor)
                            )
                        VStack(alignment: .leading, spacing: 3) {
                            Text(action.pupil.fullName)
                                .font(.headline)
                            Text(action.kind.subtitle)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                if let error = errorMessage {
                    Section {
                        Text(error)
                            .foregroundStyle(.red)
                            .font(.footnote)
                    }
                }

                BehaviorTagGrid(
                    targetType: action.kind.targetType,
                    tags: behaviorTags,
                    selectedTagId: $selectedTagId,
                    accentColor: action.kind.accentColor
                )

                Section(noteSectionTitle) {
                    TextField(
                        action.kind == .timeout
                            ? "z. B. Buch S. 42 Nr. 1–4 fertigstellen"
                            : "Kurze Notiz zum Vorfall…",
                        text: $note,
                        axis: .vertical
                    )
                    .lineLimit(3...5)
                }

                if action.kind == .timeout || isCard {
                    Section("Stundenzuordnung / Zeitpunkt") {
                        Toggle(
                            action.kind == .timeout
                                ? "Nachtrag für vergangene Stunde"
                                : "Stunde / Nachtrag zuordnen",
                            isOn: $isRetroactive
                        )
                        if isCard && outsideLesson && isRetroactive {
                            Text("Außerhalb einer laufenden Unterrichtsstunde — bitte passende Stunde wählen:")
                                .font(.caption)
                                .foregroundStyle(.orange)
                        }
                        if isRetroactive {
                            DatePicker(
                                "Datum",
                                selection: $retroactiveDate,
                                in: Calendar.current.date(byAdding: .day, value: -6, to: Date())!...Date(),
                                displayedComponents: .date
                            )
                            Picker("Unterrichtsstunde", selection: $retroactivePeriod) {
                                ForEach(1...10, id: \.self) { p in
                                    Text("\(p). Stunde").tag(p)
                                }
                            }
                        }
                    }
                }
            }
            .onAppear {
                if isCard {
                    let status = smileLessonStatus()
                    outsideLesson = !status.inActiveLesson
                    isRetroactive = !status.inActiveLesson
                    retroactiveDate = status.suggestedDate
                    retroactivePeriod = status.suggestedPeriod
                }
            }
            .navigationTitle(action.kind.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abbrechen") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Speichern") {
                        Task { await submit() }
                    }
                    .fontWeight(.bold)
                    .disabled(isSubmitting || (requiresTagOrNote && !hasReason))
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func submit() async {
        isSubmitting = true
        errorMessage = nil
        defer { isSubmitting = false }

        do {
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd"
            let dateKey = isRetroactive ? formatter.string(from: retroactiveDate) : nil
            let periodVal = isRetroactive ? retroactivePeriod : nil

            switch action.kind {
            case .green:
                try await api.issueCard(pupilId: action.pupil.id, classId: classId, cardType: "green", note: note, tagId: selectedTagId, retroactiveDate: dateKey, retroactivePeriod: periodVal, pupilName: action.pupil.fullName)
            case .yellow:
                try await api.issueCard(pupilId: action.pupil.id, classId: classId, cardType: "yellow", note: note, tagId: selectedTagId, retroactiveDate: dateKey, retroactivePeriod: periodVal, pupilName: action.pupil.fullName)
            case .red:
                try await api.issueCard(pupilId: action.pupil.id, classId: classId, cardType: "red", note: note, tagId: selectedTagId, retroactiveDate: dateKey, retroactivePeriod: periodVal, pupilName: action.pupil.fullName)
            case .timeout:
                try await api.sendToTimeout(
                    pupilId: action.pupil.id,
                    classId: classId,
                    taskAssignment: note.trimmingCharacters(in: .whitespacesAndNewlines),
                    tagId: selectedTagId,
                    retroactiveDate: dateKey,
                    retroactivePeriod: periodVal,
                    pupilName: action.pupil.fullName
                )
            case .cooldown:
                try await api.sendToCooldown(pupilId: action.pupil.id, classId: classId, note: note, tagId: selectedTagId, pupilName: action.pupil.fullName)
            }
            Haptics.notify(.success)
            onSuccess()
            dismiss()
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - Bulk Card Confirmation Sheet (Green / Yellow)

struct BulkCardConfirmSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let cardKind: SchulalltagView.BulkCardKind
    let selectedPupils: [PupilWithData]
    let classId: Int
    let behaviorTags: [BehaviorTag]
    let onSuccess: ([String]) -> Void

    @State private var selectedTagId: String? = nil
    @State private var note = ""
    @State private var isRetroactive = false
    @State private var retroactiveDate = Date()
    @State private var retroactivePeriod = 1
    @State private var outsideLesson = false
    @State private var isSubmitting = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 12) {
                        Circle()
                            .fill(cardKind.accentColor.opacity(0.2))
                            .frame(width: 44, height: 44)
                            .overlay(
                                Image(systemName: cardKind == .green ? "hand.thumbsup.fill" : "exclamationmark.triangle.fill")
                                    .foregroundStyle(cardKind.accentColor)
                            )
                        VStack(alignment: .leading, spacing: 3) {
                            Text("\(selectedPupils.count) Schüler*innen ausgewählt")
                                .font(.headline)
                            Text(cardKind.subtitle)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    Text(selectedPupils.map(\.fullName).joined(separator: ", "))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(3)
                }

                if let error = errorMessage {
                    Section {
                        Text(error)
                            .foregroundStyle(.red)
                            .font(.footnote)
                    }
                }

                BehaviorTagGrid(
                    targetType: cardKind.rawValue,
                    tags: behaviorTags,
                    selectedTagId: $selectedTagId,
                    accentColor: cardKind.accentColor
                )

                Section("Begründung / Freitext-Notiz (Pflichtfeld)") {
                    TextField("Gemeinsame Notiz für alle ausgewählten Schüler*innen…", text: $note, axis: .vertical)
                        .lineLimit(3...5)
                }

                Section("Stundenzuordnung / Zeitpunkt") {
                    Toggle("Stunde / Nachtrag zuordnen", isOn: $isRetroactive)
                    if outsideLesson && isRetroactive {
                        Text("Außerhalb einer laufenden Unterrichtsstunde — bitte passende Stunde wählen:")
                            .font(.caption)
                            .foregroundStyle(.orange)
                    }
                    if isRetroactive {
                        DatePicker(
                            "Datum",
                            selection: $retroactiveDate,
                            in: Calendar.current.date(byAdding: .day, value: -6, to: Date())!...Date(),
                            displayedComponents: .date
                        )
                        Picker("Unterrichtsstunde", selection: $retroactivePeriod) {
                            ForEach(1...10, id: \.self) { p in
                                Text("\(p). Stunde").tag(p)
                            }
                        }
                    }
                }
            }
            .onAppear {
                let status = smileLessonStatus()
                outsideLesson = !status.inActiveLesson
                isRetroactive = !status.inActiveLesson
                retroactiveDate = status.suggestedDate
                retroactivePeriod = status.suggestedPeriod
            }
            .navigationTitle(cardKind.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abbrechen") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Speichern") {
                        Task { await submit() }
                    }
                    .fontWeight(.bold)
                    .disabled(isSubmitting || selectedPupils.isEmpty || note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func submit() async {
        isSubmitting = true
        errorMessage = nil
        defer { isSubmitting = false }

        do {
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd"
            let dateKey = isRetroactive ? formatter.string(from: retroactiveDate) : nil
            let periodVal = isRetroactive ? retroactivePeriod : nil
            let targets = selectedPupils.map { BulkCardTarget(pupilId: $0.id, classId: classId) }
            let response = try await api.issueBulkCards(
                items: targets,
                cardType: cardKind.rawValue,
                note: note,
                tagId: selectedTagId,
                retroactiveDate: dateKey,
                retroactivePeriod: periodVal
            )
            Haptics.notify(.success)
            onSuccess(response.cards.map(\.id))
            dismiss()
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - Pupil Card & Timeout History Sheet

struct PupilHistorySheet: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject var api: APIClient
    let pupil: PupilWithData
    let cards: [ClassCardItem]
    let timeouts: [TimeoutIncident]
    var isReadOnly: Bool = false
    let behaviorTags: [BehaviorTag]
    var reloadTick: Int = 0
    let onRevokeCard: (String) -> Void
    let onUpdateCardNote: (String, String?, String?) -> Void
    let onDeleteTimeout: (String) -> Void

    @State private var behaviorProfile: PupilBehaviorProfile?
    @State private var cardToRevoke: ClassCardItem?
    @State private var editingCardId: String? = nil
    @State private var editingNote: String = ""
    @State private var editingTagId: String? = nil
    @State private var timeoutPendingDelete: TimeoutIncident? = nil

    private var displayedCards: [ClassCardItem] {
        if let profileCards = behaviorProfile?.cards {
            return profileCards
                .map { $0.toClassCardItem(pupilId: pupil.id, classId: pupil.classId) }
                .filter { $0.card_type != "cooldown" }
        }
        return cards
    }

    private var displayedTimeouts: [TimeoutIncident] {
        if let profileTimeouts = behaviorProfile?.timeouts {
            return profileTimeouts.map { $0.toTimeoutIncident(pupilId: pupil.id, classId: pupil.classId) }
        }
        return timeouts
    }

    var body: some View {
        NavigationStack {
            List {
                if let profile = behaviorProfile {
                    Section("Verhaltensstufe & Maßnahmen") {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("Stufe \(profile.calculation.currentStage): \(profile.calculation.stageInfo.title)")
                                    .font(.subheadline.weight(.bold))
                                Spacer()
                                Text(profile.pupil.currentRank)
                                    .font(.caption.weight(.bold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(Color.blue.opacity(0.2), in: Capsule())
                            }
                            Text("Verhaltensnote: \(profile.calculation.behaviorGrade)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        if let actions = profile.actions, !actions.isEmpty {
                            ForEach(actions) { action in
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack {
                                        Text("Stufe \(action.stage_level): \(action.stage_title)")
                                            .font(.caption.weight(.bold))
                                        Spacer()
                                        Text(action.teacher_short ?? "")
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                    if let notes = action.notes, !notes.isEmpty {
                                        Text(notes)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    if let dateStr = action.action_date ?? action.created_at {
                                        Text(formatISO(dateStr))
                                            .font(.caption2)
                                            .foregroundStyle(.tertiary)
                                    }
                                }
                            }
                        } else {
                            Text("Noch keine pädagogischen Maßnahmen dokumentiert.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                Section("Karten (\(displayedCards.count))") {
                    if displayedCards.isEmpty {
                        Text("Noch keine Karten vergeben.")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(displayedCards) { card in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(alignment: .top, spacing: 10) {
                                    Circle()
                                        .fill(cardColor(card.card_type))
                                        .frame(width: 10, height: 10)
                                        .padding(.top, 5)

                                    VStack(alignment: .leading, spacing: 4) {
                                        HStack {
                                            Text(cardLabel(card.card_type))
                                                .font(.subheadline.weight(.bold))
                                            if let tagLabel = card.tagLabel, !tagLabel.isEmpty {
                                                Text(tagLabel)
                                                    .font(.caption2.weight(.semibold))
                                                    .padding(.horizontal, 7)
                                                    .padding(.vertical, 2)
                                                    .background(cardColor(card.card_type).opacity(0.18), in: Capsule())
                                                    .foregroundStyle(cardColor(card.card_type))
                                            }
                                            Spacer()
                                            Text(card.teacher_short ?? "")
                                                .font(.caption.weight(.semibold))
                                                .foregroundStyle(.secondary)
                                            if !isReadOnly {
                                                Button {
                                                    if editingCardId == card.id {
                                                        editingCardId = nil
                                                    } else {
                                                        editingCardId = card.id
                                                        editingNote = card.note ?? ""
                                                        editingTagId = card.tag_id
                                                    }
                                                } label: {
                                                    Image(systemName: editingCardId == card.id ? "xmark.circle.fill" : "pencil")
                                                        .font(.caption)
                                                        .foregroundStyle(.blue)
                                                }
                                                .buttonStyle(.plain)
                                                .accessibilityLabel("Notiz bearbeiten")
                                            }
                                        }
                                        if let note = card.note, !note.isEmpty {
                                            Text(note)
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                        }
                                        Text(formatISO(card.created_at))
                                            .font(.caption2)
                                            .foregroundStyle(.tertiary)
                                    }
                                }

                                if editingCardId == card.id && !isReadOnly {
                                    let matchingTags = behaviorTags.filter {
                                        $0.targetType == card.card_type || $0.targetType == "all"
                                    }
                                    VStack(alignment: .leading, spacing: 8) {
                                        if !matchingTags.isEmpty {
                                            ScrollView(.horizontal, showsIndicators: false) {
                                                HStack(spacing: 6) {
                                                    ForEach(matchingTags) { tag in
                                                        let selected = editingTagId == tag.id
                                                        Button {
                                                            editingTagId = selected ? nil : tag.id
                                                        } label: {
                                                            Text(tag.label)
                                                                .font(.caption2.weight(.semibold))
                                                                .padding(.horizontal, 8)
                                                                .padding(.vertical, 4)
                                                                .background(
                                                                    selected ? cardColor(card.card_type).opacity(0.25) : Color.white.opacity(0.08),
                                                                    in: Capsule()
                                                                )
                                                                .foregroundStyle(selected ? cardColor(card.card_type) : .secondary)
                                                        }
                                                        .buttonStyle(.plain)
                                                    }
                                                }
                                            }
                                        }

                                        TextField("Notiz bearbeiten…", text: $editingNote, axis: .vertical)
                                            .font(.caption)
                                            .lineLimit(2...4)
                                            .padding(8)
                                            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))

                                        HStack {
                                            Spacer()
                                            Button("Abbrechen") {
                                                editingCardId = nil
                                            }
                                            .font(.caption)
                                            .buttonStyle(.bordered)

                                            Button("Speichern") {
                                                onUpdateCardNote(card.id, editingNote, editingTagId)
                                                editingCardId = nil
                                            }
                                            .font(.caption.weight(.bold))
                                            .buttonStyle(.borderedProminent)
                                            .disabled(
                                                card.card_type != "cooldown" &&
                                                editingNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                            )
                                        }
                                    }
                                    .padding(.top, 4)
                                }

                                if !isReadOnly {
                                    Button(role: .destructive) {
                                        cardToRevoke = card
                                    } label: {
                                        Text("Widerrufen")
                                            .font(.caption.weight(.bold))
                                    }
                                    .buttonStyle(.borderless)
                                }
                            }
                            .swipeActions(edge: .trailing) {
                                if !isReadOnly {
                                    Button(role: .destructive) {
                                        cardToRevoke = card
                                    } label: {
                                        Label("Widerrufen", systemImage: "arrow.uturn.backward")
                                    }
                                }
                            }
                        }
                    }
                }

                Section("Lernwerkstatt: Time-Out & Cool-Down (\(displayedTimeouts.count))") {
                    if displayedTimeouts.isEmpty {
                        Text("Keine Lernwerkstatt-Einträge.")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(displayedTimeouts) { item in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(item.isCooldown ? "❄️ Cool-Down" : "⏱️ Time-Out")
                                        .font(.subheadline.weight(.bold))
                                        .foregroundStyle(item.isCooldown ? .cyan : .orange)
                                    Spacer()
                                    Text(item.statusBadgeLabel)
                                        .font(.caption2.weight(.bold))
                                        .foregroundStyle(
                                            item.isNoShow
                                                ? Color(red: 1.0, green: 0.71, blue: 0.67)
                                                : item.statusBadgeColor
                                        )
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 2)
                                        .background(
                                            item.isNoShow
                                                ? Color(red: 0.58, green: 0.0, blue: 0.04).opacity(0.72)
                                                : item.statusBadgeColor.opacity(0.2),
                                            in: Capsule()
                                        )
                                    if !isReadOnly {
                                        Button(role: .destructive) {
                                            timeoutPendingDelete = item
                                        } label: {
                                            Image(systemName: "trash")
                                                .font(.caption)
                                                .foregroundStyle(.red)
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityLabel("Eintrag löschen")
                                    }
                                }
                                if let tagLabel = item.tag_label, !tagLabel.isEmpty {
                                    BehaviorTagChip(label: tagLabel, color: item.isCooldown ? .cyan : .orange)
                                }
                                if !item.task_assignment.isEmpty && item.task_assignment != item.tag_label {
                                    Text(item.task_assignment)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                if let note = item.resolution_note?.trimmingCharacters(in: .whitespacesAndNewlines),
                                   !note.isEmpty {
                                    Text("Notiz: \(note)")
                                        .font(.caption2)
                                        .foregroundStyle(
                                            item.isNoShow
                                                ? Color(red: 1.0, green: 0.71, blue: 0.67)
                                                : Color.secondary
                                        )
                                }
                                Text("\(item.sent_by_short ?? "") · \(formatISO(item.sent_at))")
                                    .font(.caption2)
                                    .foregroundStyle(.tertiary)
                            }
                            .swipeActions(edge: .trailing) {
                                if !isReadOnly {
                                    Button(role: .destructive) {
                                        timeoutPendingDelete = item
                                    } label: {
                                        Label("Löschen", systemImage: "trash")
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle(pupil.fullName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
            }
            .task(id: "\(pupil.id)-\(reloadTick)") {
                behaviorProfile = try? await api.getPupilBehaviorProfile(pupilId: pupil.id)
            }
            .confirmationDialog(
                "Karte widerrufen?",
                isPresented: Binding(
                    get: { cardToRevoke != nil },
                    set: { if !$0 { cardToRevoke = nil } }
                ),
                titleVisibility: .visible,
                presenting: cardToRevoke
            ) { card in
                Button("Widerrufen", role: .destructive) {
                    onRevokeCard(card.id)
                    cardToRevoke = nil
                    dismiss()
                }
                Button("Abbrechen", role: .cancel) {
                    cardToRevoke = nil
                }
            } message: { card in
                Text("Möchten Sie die \(cardLabel(card.card_type)) für \(pupil.fullName) wirklich widerrufen? Diese Aktion kann nicht rückgängig gemacht werden.")
            }
            .alert(
                "Lernwerkstatt-Eintrag löschen?",
                isPresented: Binding(
                    get: { timeoutPendingDelete != nil },
                    set: { if !$0 { timeoutPendingDelete = nil } }
                ),
                presenting: timeoutPendingDelete
            ) { item in
                Button("Abbrechen", role: .cancel) {
                    timeoutPendingDelete = nil
                }
                Button("Löschen", role: .destructive) {
                    onDeleteTimeout(item.id)
                    timeoutPendingDelete = nil
                }
            } message: { item in
                Text("Möchten Sie den \(item.isCooldown ? "Cool-Down" : "Time-Out")-Eintrag wirklich unwiderruflich löschen?")
            }
        }
    }

    private func cardColor(_ type: String) -> Color {
        switch type {
        case "green": return .green
        case "yellow": return .yellow
        case "red": return .red
        default: return .cyan
        }
    }

    private func cardLabel(_ type: String) -> String {
        switch type {
        case "green": return "Grüne Karte"
        case "yellow": return "Gelbe Karte"
        case "red": return "Rote Karte"
        default: return "Cool-Down"
        }
    }

    private func formatISO(_ iso: String) -> String {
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
