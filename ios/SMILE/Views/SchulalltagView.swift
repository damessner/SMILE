import SwiftUI

struct SchulalltagView: View {
    @EnvironmentObject var api: APIClient
    let user: User
    var onActiveCountChanged: (Int) -> Void

    @State private var classes: [SchoolClass] = []
    @State private var selectedClassId: Int?
    @State private var pupils: [PupilWithData] = []
    @State private var classCards: [ClassCardItem] = []
    @State private var classTimeouts: [TimeoutIncident] = []
    @State private var behaviorTags: [BehaviorTag] = []
    @State private var timetable: TimetableResponse?

    @State private var searchQuery = ""
    @State private var selectedRankFilter: AssessmentRank? = nil
    @State private var isLoading = false
    @State private var errorMessage: String?

    @State private var isSelectionMode = false
    @State private var selectedPupilIds: Set<Int> = []
    @State private var selectedBulkTagId: String? = nil
    @State private var bulkNote = ""
    @State private var isSubmittingBulk = false

    @State private var pendingAction: PendingPupilAction?
    @State private var selectedPupilHistory: PupilWithData?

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

    private var currentClass: SchoolClass? {
        classes.first(where: { $0.id == selectedClassId })
    }

    private var displayedSubjectCode: String? {
        if let lesson = timetable?.currentLesson, lesson.classId == selectedClassId {
            return lesson.subjectCode
        }
        return nil
    }

    private var filteredPupils: [PupilWithData] {
        pupils.filter { p in
            let matchesSearch = searchQuery.isEmpty || p.fullName.localizedCaseInsensitiveContains(searchQuery)
            let matchesRank = selectedRankFilter == nil || p.effectiveRank(forSubject: displayedSubjectCode) == selectedRankFilter
            return matchesSearch && matchesRank
        }
    }

    private var bulkBehaviorTags: [BehaviorTag] {
        behaviorTags.filter {
            $0.targetType == "green" || $0.targetType == "yellow" || $0.targetType == "all"
        }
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
                        Task { await loadInitialData() }
                    }
                    .font(.caption.bold())
                }
                .padding(.horizontal)
                .padding(.vertical, 8)
                .background(Color.red.opacity(0.12))
            }

            if isLoading && pupils.isEmpty {
                Spacer()
                ProgressView("Schülerliste wird geladen…")
                Spacer()
            } else if filteredPupils.isEmpty {
                ContentUnavailableView(
                    "Keine Schüler*innen gefunden",
                    systemImage: "person.slash",
                    description: Text("Passen Sie die Suche oder den Rang-Filter an.")
                )
            } else {
                List {
                    Section {
                        ForEach(filteredPupils) { pupil in
                            let isSelected = isSelectionMode && selectedPupilIds.contains(pupil.id)
                            pupilRow(for: pupil)
                                .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
                                .listRowBackground(
                                    RoundedRectangle(cornerRadius: 12)
                                        .fill(
                                            isSelected
                                                ? Color.blue.opacity(0.14)
                                                : Color(red: 0.06, green: 0.08, blue: 0.13)
                                        )
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 12)
                                                .stroke(
                                                    isSelected ? Color.blue.opacity(0.75) : Color.clear,
                                                    lineWidth: 1.5
                                                )
                                        )
                                )
                        }
                    } header: {
                        HStack {
                            Text("Klasse \(currentClass?.name ?? "") · \(filteredPupils.count) Schüler*innen")
                                .font(.caption.weight(.bold))
                            Spacer()
                            Text(isSelectionMode ? "Antippen zum Auswählen" : "Zähler links · Aktion rechts")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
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
            ToolbarItem(placement: .topBarTrailing) {
                Button(isSelectionMode ? "Fertig" : "Auswählen") {
                    Haptics.impact(.light)
                    isSelectionMode.toggle()
                    if !isSelectionMode {
                        clearBulkSelection()
                    }
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.blue)
            }
        }
        .safeAreaInset(edge: .bottom) {
            if isSelectionMode && !selectedPupilIds.isEmpty {
                bulkActionDock
            }
        }
        .sheet(item: $pendingAction) { action in
            if let cid = selectedClassId {
                ActionConfirmSheet(
                    action: action,
                    classId: cid,
                    behaviorTags: behaviorTags.filter {
                        $0.targetType == action.kind.tagTargetType || $0.targetType == "all"
                    },
                    onSuccess: {
                        Task { await loadClassDetails(classId: cid) }
                    }
                )
                .environmentObject(api)
            }
        }
        .sheet(item: $selectedPupilHistory) { pupil in
            PupilHistorySheet(
                pupil: pupil,
                cards: classCards.filter { $0.pupil_id == pupil.id && $0.card_type != "cooldown" },
                timeouts: classTimeouts.filter { $0.pupil_id == pupil.id },
                behaviorTags: behaviorTags,
                onRevokeCard: { cardId in
                    Task {
                        try? await api.revokeCard(cardId: cardId)
                        Haptics.notify(.success)
                        if let cid = selectedClassId {
                            await loadClassDetails(classId: cid)
                        }
                    }
                },
                onUpdateCardNote: { cardId, note, tagId in
                    Task {
                        do {
                            try await api.updateCardNote(
                                cardId: cardId,
                                note: note,
                                tagId: tagId,
                                updateTag: true
                            )
                            Haptics.notify(.success)
                            if let cid = selectedClassId {
                                await loadClassDetails(classId: cid)
                            }
                        } catch {
                            Haptics.notify(.error)
                            errorMessage = error.localizedDescription
                        }
                    }
                },
                onDeleteTimeout: { timeoutId in
                    Task {
                        do {
                            try await api.deleteTimeout(id: timeoutId)
                            Haptics.notify(.success)
                            if let cid = selectedClassId {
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
            if let cid = selectedClassId {
                Task { await loadClassDetails(classId: cid) }
            }
        }
        .task {
            await loadInitialData()
        }
        .task {
            // Lightweight live refresh: another teacher's cards/time-outs appear
            // without leaving the class. Pull-to-refresh remains available.
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                guard !Task.isCancelled else { break }
                await refreshFromServer()
            }
        }
        .onChange(of: selectedClassId) { _, newId in
            clearBulkSelection()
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
                    if selectedClassId != lesson.classId {
                        Button("Zur Stunde") {
                            selectedClassId = lesson.classId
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
                        ForEach(classes) { cls in
                            Button {
                                selectedClassId = cls.id
                            } label: {
                                HStack {
                                    Text("Klasse \(cls.name)")
                                    if cls.id == selectedClassId {
                                        Image(systemName: "checkmark")
                                    }
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "graduationcap.fill")
                            Text("Klasse \(currentClass?.name ?? "–")")
                                .fontWeight(.bold)
                            Image(systemName: "chevron.down")
                                .font(.caption2)
                        }
                        .font(.subheadline)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Color.blue.opacity(0.22), in: Capsule())
                        .foregroundStyle(.white)
                    }

                    Divider().frame(height: 20)

                    rankFilterChip(title: "Alle", rank: nil)
                    rankFilterChip(title: "Meister", rank: .meister)
                    rankFilterChip(title: "Geselle", rank: .geselle)
                    rankFilterChip(title: "Lehrling", rank: .lehrling)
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

    private func pupilRow(for pupil: PupilWithData) -> some View {
        let rank = pupil.effectiveRank(forSubject: displayedSubjectCode)
        let greenCount = classCards.filter { $0.pupil_id == pupil.id && $0.card_type == "green" }.count
        let yellowCount = classCards.filter { $0.pupil_id == pupil.id && $0.card_type == "yellow" }.count
        let redCount = classCards.filter { $0.pupil_id == pupil.id && $0.card_type == "red" }.count
        let timeoutCount = classTimeouts.filter { $0.pupil_id == pupil.id && !$0.isCooldown }.count
        let cooldownCount = classTimeouts.filter { $0.pupil_id == pupil.id && $0.isCooldown }.count
        let activeIncident = classTimeouts.first { $0.pupil_id == pupil.id && $0.status == "active" }
        let isSelected = selectedPupilIds.contains(pupil.id)

        return Group {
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
                                        .stroke(isSelected ? Color.blue : Color.white.opacity(0.32), lineWidth: 1.5)
                                )
                            if isSelected {
                                Image(systemName: "checkmark")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(.white)
                            }
                        }

                        pupilNameContent(pupil: pupil, rank: rank, activeIncident: activeIncident)
                        Spacer(minLength: 4)
                        countersBlock(green: greenCount, yellow: yellowCount, red: redCount, timeout: timeoutCount, cooldown: cooldownCount)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            } else {
                ViewThatFits(in: .horizontal) {
                    // Wide layout (iPad / Landscape)
                    HStack(spacing: 10) {
                        pupilNameTile(pupil: pupil, rank: rank, activeIncident: activeIncident)
                        Spacer(minLength: 4)
                        countersBlock(green: greenCount, yellow: yellowCount, red: redCount, timeout: timeoutCount, cooldown: cooldownCount)
                        actionButtonsBlock(for: pupil, activeIncident: activeIncident)
                    }

                    // Compact layout (iPhone Portrait)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            pupilNameTile(pupil: pupil, rank: rank, activeIncident: activeIncident)
                            Spacer()
                            countersBlock(green: greenCount, yellow: yellowCount, red: redCount, timeout: timeoutCount, cooldown: cooldownCount)
                        }
                        HStack {
                            Spacer()
                            actionButtonsBlock(for: pupil, activeIncident: activeIncident)
                        }
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func pupilNameContent(pupil: PupilWithData, rank: AssessmentRank, activeIncident: TimeoutIncident?) -> some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 4)
                .fill(rank.color)
                .frame(width: 5, height: 36)

            VStack(alignment: .leading, spacing: 2) {
                Text(pupil.fullName)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                    .lineLimit(1)

                HStack(spacing: 6) {
                    Text(rank.rawValue)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(rank.color)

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

    private func pupilNameTile(pupil: PupilWithData, rank: AssessmentRank, activeIncident: TimeoutIncident?) -> some View {
        Button {
            selectedPupilHistory = pupil
        } label: {
            pupilNameContent(pupil: pupil, rank: rank, activeIncident: activeIncident)
        }
        .buttonStyle(.plain)
    }

    private var bulkActionDock: some View {
        VStack(spacing: 10) {
            HStack {
                Text("\(selectedPupilIds.count) ausgewählt")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                Spacer()
                Button("Leeren") {
                    Haptics.impact(.light)
                    clearBulkSelection()
                }
                .font(.caption.weight(.bold))
                .foregroundStyle(.blue)
            }

            if !bulkBehaviorTags.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(bulkBehaviorTags) { tag in
                            let selected = selectedBulkTagId == tag.id
                            Button {
                                Haptics.impact(.light)
                                selectedBulkTagId = selected ? nil : tag.id
                            } label: {
                                Text(tag.label)
                                    .font(.caption.weight(.semibold))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 6)
                                    .background(
                                        selected ? Color.blue.opacity(0.28) : Color.white.opacity(0.08),
                                        in: Capsule()
                                    )
                                    .overlay(
                                        Capsule()
                                            .stroke(selected ? Color.blue : Color.white.opacity(0.12), lineWidth: 1)
                                    )
                                    .foregroundStyle(selected ? .white : .secondary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }

            TextField("Optionale Notiz für alle ausgewählten…", text: $bulkNote)
                .textFieldStyle(.plain)
                .font(.caption)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
                .foregroundStyle(.white)

            HStack(spacing: 10) {
                Button {
                    Task { await submitBulkCards(cardType: "green") }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "hand.thumbsup.fill")
                        Text("Grüne Karte (\(selectedPupilIds.count))")
                            .fontWeight(.bold)
                    }
                    .font(.caption)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 11)
                    .background(Color.green.opacity(0.22), in: RoundedRectangle(cornerRadius: 12))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12)
                            .stroke(Color.green.opacity(0.55), lineWidth: 1)
                    )
                    .foregroundStyle(.green)
                }
                .buttonStyle(.plain)
                .disabled(isSubmittingBulk)

                Button {
                    Task { await submitBulkCards(cardType: "yellow") }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill")
                        Text("Gelbe Karte (\(selectedPupilIds.count))")
                            .fontWeight(.bold)
                    }
                    .font(.caption)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 11)
                    .background(Color.yellow.opacity(0.22), in: RoundedRectangle(cornerRadius: 12))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12)
                            .stroke(Color.yellow.opacity(0.55), lineWidth: 1)
                    )
                    .foregroundStyle(.yellow)
                }
                .buttonStyle(.plain)
                .disabled(isSubmittingBulk)
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, 12)
        .padding(.bottom, 12)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13))
        .overlay(
            Rectangle()
                .frame(height: 1)
                .foregroundStyle(Color.white.opacity(0.10)),
            alignment: .top
        )
    }

    private func togglePupilSelection(_ pupilId: Int) {
        Haptics.impact(.light)
        if selectedPupilIds.contains(pupilId) {
            selectedPupilIds.remove(pupilId)
        } else {
            selectedPupilIds.insert(pupilId)
        }
    }

    private func clearBulkSelection() {
        selectedPupilIds.removeAll()
        selectedBulkTagId = nil
        bulkNote = ""
    }

    private func submitBulkCards(cardType: String) async {
        guard let cid = selectedClassId, !selectedPupilIds.isEmpty else { return }
        guard cardType == "green" || cardType == "yellow" else { return }

        isSubmittingBulk = true
        errorMessage = nil
        defer { isSubmittingBulk = false }

        let tagLabel = selectedBulkTagId.flatMap { id in behaviorTags.first(where: { $0.id == id })?.label }
        let trimmedNote = bulkNote.trimmingCharacters(in: .whitespacesAndNewlines)
        let combinedNote: String?
        switch (tagLabel, trimmedNote.isEmpty ? nil : trimmedNote) {
        case let (tag?, note?):
            combinedNote = "\(tag): \(note)"
        case let (tag?, nil):
            combinedNote = tag
        case let (nil, note?):
            combinedNote = note
        case (nil, nil):
            combinedNote = nil
        }

        let targets = selectedPupilIds.sorted().map { BulkCardTarget(pupilId: $0, classId: cid) }
        do {
            _ = try await api.issueBulkCards(items: targets, cardType: cardType, note: combinedNote)
            Haptics.notify(.success)
            clearBulkSelection()
            isSelectionMode = false
            await loadClassDetails(classId: cid)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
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
        HStack(spacing: 6) {
            cardActionButton(title: "Grün", color: .green, icon: "hand.thumbsup.fill") {
                Haptics.impact(.light)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .green)
            }

            cardActionButton(title: "Gelb", color: .yellow, icon: "exclamationmark.triangle.fill") {
                Haptics.impact(.medium)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .yellow)
            }

            cardActionButton(title: "Rot", color: .red, icon: "octagon.fill") {
                Haptics.impact(.heavy)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .red)
            }

            cardActionButton(
                title: "Time-Out",
                color: .orange,
                icon: "clock.arrow.circlepath",
                disabled: activeIncident != nil
            ) {
                Haptics.impact(.medium)
                pendingAction = PendingPupilAction(pupil: pupil, kind: .timeout)
            }

            cardActionButton(
                title: "Cool-Down",
                color: .cyan,
                icon: "snowflake",
                disabled: activeIncident != nil
            ) {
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
            async let classesReq = api.getClasses()
            async let timetableReq = try? api.getCurrentTimetable()
            async let activeReq = try? api.getActiveTimeouts()
            async let tagsReq = try? api.getBehaviorTags()

            let loadedClasses = try await classesReq
            let loadedTimetable = await timetableReq
            let activeTimeouts = await activeReq
            let loadedTags = await tagsReq

            self.classes = loadedClasses.filter { $0.id != 999 }
            self.timetable = loadedTimetable
            if let loadedTags = loadedTags {
                self.behaviorTags = loadedTags
            }
            if let active = activeTimeouts {
                onActiveCountChanged(active.count)
            }

            // Default to the teacher's current lesson class if available
            let hadSelection = selectedClassId != nil
            if let lessonClassId = loadedTimetable?.currentLesson?.classId,
               self.classes.contains(where: { $0.id == lessonClassId }) {
                self.selectedClassId = lessonClassId
            } else if selectedClassId == nil {
                self.selectedClassId = self.classes.first?.id
            }

            // onChange(of: selectedClassId) already loads when the selection changed,
            // so only load here when the selection was already set (e.g. "Erneut").
            if hadSelection, let cid = self.selectedClassId {
                await loadClassDetails(classId: cid)
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadClassDetails(classId: Int) async {
        do {
            async let pupilsRes = api.getClassPupils(classId: classId)
            async let cardsRes = api.getClassCards(classId: classId)
            async let timeoutsRes = api.getClassTimeouts(classId: classId)
            async let activeRes = try? api.getActiveTimeouts()

            let (pData, cData, tData, activeData) = try await (pupilsRes, cardsRes, timeoutsRes, activeRes)
            self.pupils = pData.pupils
            self.classCards = cData
            self.classTimeouts = tData
            if let active = activeData {
                onActiveCountChanged(active.count)
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Refresh the timetable, the Lernwerkstatt badge and the open class without
    /// showing the full-screen loading state.
    private func refreshFromServer() async {
        async let timetableReq = try? api.getCurrentTimetable()
        async let activeReq = try? api.getActiveTimeouts()

        let loadedTimetable = await timetableReq
        let activeTimeouts = await activeReq

        self.timetable = loadedTimetable
        if let active = activeTimeouts {
            onActiveCountChanged(active.count)
        }
        if let cid = selectedClassId {
            await loadClassDetails(classId: cid)
        }
    }
}

// MARK: - Action Confirmation Sheet (Card / Time-Out / Cool-Down)

struct ActionConfirmSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let action: SchulalltagView.PendingPupilAction
    let classId: Int
    let behaviorTags: [BehaviorTag]
    let onSuccess: () -> Void

    @State private var note = ""
    @State private var selectedTagId: String? = nil
    @State private var isRetroactive = false
    @State private var retroactiveDate = Date()
    @State private var retroactivePeriod = 1
    @State private var isSubmitting = false
    @State private var errorMessage: String?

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

                if !behaviorTags.isEmpty {
                    Section("Schnellauswahl (Tag)") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(behaviorTags) { tag in
                                    let selected = selectedTagId == tag.id
                                    Button {
                                        Haptics.impact(.light)
                                        selectedTagId = selected ? nil : tag.id
                                    } label: {
                                        Text(tag.label)
                                            .font(.caption.weight(.semibold))
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 6)
                                            .background(
                                                selected ? action.kind.accentColor.opacity(0.25) : Color.white.opacity(0.08),
                                                in: Capsule()
                                            )
                                            .overlay(
                                                Capsule()
                                                    .stroke(
                                                        selected ? action.kind.accentColor : Color.white.opacity(0.15),
                                                        lineWidth: 1
                                                    )
                                            )
                                            .foregroundStyle(selected ? action.kind.accentColor : .primary)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }

                Section(action.kind == .timeout ? "Arbeitsauftrag für die Lernwerkstatt (Pflichtfeld)" : "Notiz / Begründung (optional)") {
                    TextField(
                        action.kind == .timeout
                            ? "z. B. Buch S. 42 Nr. 1–4 fertigstellen"
                            : "Kurze Notiz zum Vorfall…",
                        text: $note,
                        axis: .vertical
                    )
                    .lineLimit(3...5)
                }

                if action.kind == .timeout {
                    Section("Zeitpunkt") {
                        Toggle("Nachtrag für vergangene Stunde", isOn: $isRetroactive)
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
                    .disabled(isSubmitting || (action.kind == .timeout && note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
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
            switch action.kind {
            case .green:
                try await api.issueCard(pupilId: action.pupil.id, classId: classId, cardType: "green", note: note, tagId: selectedTagId)
            case .yellow:
                try await api.issueCard(pupilId: action.pupil.id, classId: classId, cardType: "yellow", note: note, tagId: selectedTagId)
            case .red:
                try await api.issueCard(pupilId: action.pupil.id, classId: classId, cardType: "red", note: note, tagId: selectedTagId)
            case .timeout:
                let formatter = DateFormatter()
                formatter.dateFormat = "yyyy-MM-dd"
                let dateKey = isRetroactive ? formatter.string(from: retroactiveDate) : nil
                let periodVal = isRetroactive ? retroactivePeriod : nil
                try await api.sendToTimeout(
                    pupilId: action.pupil.id,
                    classId: classId,
                    taskAssignment: note.trimmingCharacters(in: .whitespacesAndNewlines),
                    retroactiveDate: dateKey,
                    retroactivePeriod: periodVal,
                    tagId: selectedTagId
                )
            case .cooldown:
                try await api.sendToCooldown(pupilId: action.pupil.id, classId: classId, note: note, tagId: selectedTagId)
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

// MARK: - Pupil Card & Timeout History Sheet

struct PupilHistorySheet: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject var api: APIClient
    let pupil: PupilWithData
    let cards: [ClassCardItem]
    let timeouts: [TimeoutIncident]
    let behaviorTags: [BehaviorTag]
    let onRevokeCard: (String) -> Void
    let onUpdateCardNote: (String, String?, String?) -> Void
    let onDeleteTimeout: (String) -> Void

    @State private var behaviorProfile: PupilBehaviorProfile?
    @State private var editingCardId: String? = nil
    @State private var editingNote: String = ""
    @State private var editingTagId: String? = nil
    @State private var timeoutPendingDelete: TimeoutIncident? = nil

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

                Section("Karten (\(cards.count))") {
                    if cards.isEmpty {
                        Text("Noch keine Karten vergeben.")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(cards) { card in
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
                                            Button {
                                                if editingCardId == card.id {
                                                    editingCardId = nil
                                                } else {
                                                    editingCardId = card.id
                                                    editingNote = card.note ?? ""
                                                    editingTagId = card.tagId
                                                }
                                            } label: {
                                                Image(systemName: editingCardId == card.id ? "xmark.circle.fill" : "pencil")
                                                    .font(.caption)
                                                    .foregroundStyle(.blue)
                                            }
                                            .buttonStyle(.plain)
                                            .accessibilityLabel("Notiz bearbeiten")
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

                                if editingCardId == card.id {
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
                                        }
                                    }
                                    .padding(.top, 4)
                                }
                            }
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) {
                                    onRevokeCard(card.id)
                                    dismiss()
                                } label: {
                                    Label("Widerrufen", systemImage: "arrow.uturn.backward")
                                }
                            }
                        }
                    }
                }

                Section("Lernwerkstatt: Time-Out & Cool-Down (\(timeouts.count))") {
                    if timeouts.isEmpty {
                        Text("Keine Lernwerkstatt-Einträge.")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(timeouts) { item in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(item.isCooldown ? "❄️ Cool-Down" : "⏱️ Time-Out")
                                        .font(.subheadline.weight(.bold))
                                        .foregroundStyle(item.isCooldown ? .cyan : .orange)
                                    Spacer()
                                    Text(item.status == "active" ? "Aktiv" : "Erledigt")
                                        .font(.caption2.weight(.bold))
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(
                                            (item.status == "active" ? Color.orange : Color.green).opacity(0.2),
                                            in: Capsule()
                                        )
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
                                if !item.task_assignment.isEmpty {
                                    Text(item.task_assignment)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Text("\(item.sent_by_short ?? "") · \(formatISO(item.sent_at))")
                                    .font(.caption2)
                                    .foregroundStyle(.tertiary)
                            }
                            .swipeActions(edge: .trailing) {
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
            .navigationTitle(pupil.fullName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
            }
            .task(id: pupil.id) {
                behaviorProfile = try? await api.getPupilBehaviorProfile(pupilId: pupil.id)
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
