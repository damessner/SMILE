import SwiftUI

struct LernwerkstattIntakeSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let behaviorTags: [BehaviorTag]
    let onCreated: () -> Void

    @State private var context: TimeoutIntakeContext?
    @State private var isLoadingContext = true
    @State private var contextError: String?

    @State private var searchQuery = ""
    @State private var selectedPupil: TimeoutIntakePupil?
    @State private var selectedPeriod: Int = 1
    @State private var selectedTeacherId: Int?
    @State private var userOverrodeTeacher = false
    @State private var kind: String = "timeout" // "timeout" | "cooldown"
    @State private var selectedTagId: String?
    @State private var taskAssignment = ""
    @State private var markArrivedImmediately = true

    @State private var sameDayIncidents: [SameDayTimeoutIncident] = []
    @State private var isLoadingSameDay = false
    @State private var isSubmitting = false
    @State private var submitError: String?
    @State private var duplicatePrompt: SameDayIncidentsPrompt?

    private var surfaceBg: Color { Color(red: 0.04, green: 0.06, blue: 0.10) }
    private var cardBg: Color { Color(red: 0.08, green: 0.11, blue: 0.17) }
    private var cardBorder: Color { Color.white.opacity(0.08) }
    private var accentColor: Color { kind == "cooldown" ? .cyan : .orange }

    private var filteredPupils: [TimeoutIntakePupil] {
        LernwerkstattIntakeHelpers.filterIntakePupils(
            pupils: context?.pupils ?? [],
            query: searchQuery
        )
    }

    private var matchedLesson: TimeoutIntakeLesson? {
        guard let context, let pupil = selectedPupil else { return nil }
        return LernwerkstattIntakeHelpers.findMatchingIntakeLesson(
            dayLessons: context.dayLessons,
            classId: pupil.classId,
            period: selectedPeriod
        )
    }

    private var relevantTags: [BehaviorTag] {
        behaviorTags
            .filter { $0.isActive && $0.targetType == kind }
            .sorted { $0.sortOrder < $1.sortOrder }
    }

    private var hasValidReason: Bool {
        if kind == "cooldown" { return true }
        return selectedTagId != nil || !taskAssignment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var canSubmit: Bool {
        guard let context, selectedPupil != nil else { return false }
        guard context.canSelectSender else { return false }
        return !isSubmitting && hasValidReason
    }

    var body: some View {
        NavigationStack {
            ZStack {
                surfaceBg.ignoresSafeArea()

                VStack(spacing: 0) {
                    if isLoadingContext && context == nil {
                        Spacer()
                        ProgressView("Kontext wird geladen…")
                            .tint(.orange)
                        Spacer()
                    } else if let error = contextError, context == nil {
                        offlineRetryState(error)
                    } else if selectedPupil == nil {
                        stepOnePupilSearch
                    } else {
                        stepTwoDetailsForm
                    }
                }
            }
            .navigationTitle("Schüler*in eintragen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.subheadline.weight(.semibold))
                    }
                    .accessibilityLabel("Schließen")
                }
            }
            .safeAreaInset(edge: .bottom) {
                if selectedPupil != nil, context != nil {
                    stickyActionBar
                }
            }
            .task {
                await loadContext()
            }
            .alert(
                duplicatePrompt?.title ?? "Time-Out heute bereits vorhanden",
                isPresented: Binding(
                    get: { duplicatePrompt != nil },
                    set: { if !$0 { duplicatePrompt = nil } }
                ),
                presenting: duplicatePrompt
            ) { prompt in
                Button(prompt.cancelButtonLabel, role: .cancel) {
                    duplicatePrompt = nil
                }
                Button(prompt.confirmButtonLabel) {
                    duplicatePrompt = nil
                    Task { await submit(confirmDuplicateDay: true) }
                }
            } message: { prompt in
                Text(prompt.message)
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }

    // MARK: - Error Retry State (Online-Only)

    private func offlineRetryState(_ message: String) -> some View {
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: "wifi.exclamationmark")
                .font(.system(size: 36))
                .foregroundStyle(.orange)
            Text("Direkteintrag benötigt Verbindung")
                .font(.headline)
                .foregroundStyle(.white)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
            Button {
                Task { await loadContext() }
            } label: {
                Label("Erneut versuchen", systemImage: "arrow.clockwise")
                    .font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.borderedProminent)
            .tint(.orange)
            Spacer()
        }
        .padding()
    }

    // MARK: - Step 1: Pupil Search

    private var stepOnePupilSearch: some View {
        VStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
                Text("SCHÜLER*IN AUSWÄHLEN")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.secondary)
                    .tracking(0.6)

                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(.secondary)
                    TextField("Name oder Klasse suchen…", text: $searchQuery)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .foregroundStyle(.white)
                    if !searchQuery.isEmpty {
                        Button {
                            searchQuery = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(cardBg, in: RoundedRectangle(cornerRadius: 12))
                .overlay(
                    RoundedRectangle(cornerRadius: 12)
                        .stroke(cardBorder, lineWidth: 1)
                )
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)

            if filteredPupils.isEmpty {
                Spacer()
                ContentUnavailableView(
                    "Keine Schüler*innen gefunden",
                    systemImage: "person.crop.circle.badge.questionmark",
                    description: Text("Bitte Suchbegriff oder Klasse prüfen.")
                )
                Spacer()
            } else {
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(filteredPupils) { pupil in
                            Button {
                                selectPupil(pupil)
                            } label: {
                                HStack(spacing: 12) {
                                    Circle()
                                        .fill(Color.orange.opacity(0.18))
                                        .frame(width: 38, height: 38)
                                        .overlay(
                                            Text(LernwerkstattIntakeHelpers.pupilInitials(pupil.fullName))
                                                .font(.caption.weight(.bold))
                                                .foregroundStyle(.orange)
                                        )

                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(pupil.fullName)
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(.white)
                                        Text("Klasse \(pupil.className)")
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }

                                    Spacer()

                                    Image(systemName: "chevron.right")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 10)
                                .background(cardBg, in: RoundedRectangle(cornerRadius: 12))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12)
                                        .stroke(cardBorder, lineWidth: 1)
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 20)
                }
            }
        }
    }

    // MARK: - Step 2: Details Form

    private var stepTwoDetailsForm: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let pupil = selectedPupil {
                    selectedPupilCard(pupil)
                }

                if context?.canSelectSender == false {
                    HStack(spacing: 8) {
                        Image(systemName: "lock.fill")
                            .foregroundStyle(.orange)
                        Text("Schreibgeschützte Ansicht — Direkteintrag ist nicht verfügbar.")
                            .font(.caption)
                            .foregroundStyle(.orange)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
                }

                if kind == "timeout" && !sameDayIncidents.isEmpty {
                    sameDayWarningBanner
                }

                periodAndTeacherRow

                if let lesson = matchedLesson {
                    HStack(spacing: 8) {
                        Image(systemName: "calendar.badge.clock")
                            .font(.caption)
                            .foregroundStyle(.blue)
                        Text(timetableMatchText(lesson))
                            .font(.caption)
                            .foregroundStyle(Color(red: 0.72, green: 0.85, blue: 1.0))
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.blue.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10)
                            .stroke(Color.blue.opacity(0.28), lineWidth: 1)
                    )
                }

                kindSelector

                if !relevantTags.isEmpty {
                    behaviorTagSection
                }

                taskAssignmentSection

                immediateArrivalToggleCard

                if let submitError {
                    HStack(spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(.red)
                        Text(submitError)
                            .font(.caption)
                            .foregroundStyle(.red)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.red.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 24)
        }
    }

    private func selectedPupilCard(_ pupil: TimeoutIntakePupil) -> some View {
        HStack(spacing: 12) {
            Circle()
                .fill(accentColor.opacity(0.20))
                .frame(width: 44, height: 44)
                .overlay(
                    Text(LernwerkstattIntakeHelpers.pupilInitials(pupil.fullName))
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(accentColor)
                )

            VStack(alignment: .leading, spacing: 2) {
                Text(pupil.fullName)
                    .font(.headline.weight(.bold))
                    .foregroundStyle(.white)
                Text("Klasse \(pupil.className)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Spacer()

            Button("Ändern") {
                selectedPupil = nil
                sameDayIncidents = []
                submitError = nil
                userOverrodeTeacher = false
            }
            .font(.caption.weight(.semibold))
            .buttonStyle(.bordered)
            .tint(.orange)
            .controlSize(.small)
        }
        .padding(12)
        .background(cardBg, in: RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(cardBorder, lineWidth: 1)
        )
    }

    private var sameDayWarningBanner: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(.yellow)
                Text(
                    sameDayIncidents.count == 1
                        ? "Heute bereits 1 Time-Out vorhanden"
                        : "Heute bereits \(sameDayIncidents.count) Time-Outs vorhanden"
                )
                .font(.caption.weight(.bold))
                .foregroundStyle(.yellow)
            }
            ForEach(sameDayIncidents) { inc in
                let sender = inc.sentByName ?? inc.sentByShort ?? "Lehrperson"
                let detail = inc.tagLabel ?? inc.taskAssignment ?? ""
                Text("• \(sender)\(detail.isEmpty ? "" : " · \(detail)")")
                    .font(.caption2)
                    .foregroundStyle(.white.opacity(0.85))
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.yellow.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(Color.yellow.opacity(0.35), lineWidth: 1)
        )
    }

    private var periodAndTeacherRow: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 6) {
                Text("STUNDE")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.secondary)
                Picker("Stunde", selection: $selectedPeriod) {
                    ForEach(1...10, id: \.self) { period in
                        Text("\(period). Stunde").tag(period)
                    }
                }
                .pickerStyle(.menu)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(cardBg, in: RoundedRectangle(cornerRadius: 10))
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(cardBorder, lineWidth: 1)
                )
                .onChange(of: selectedPeriod) { _, newPeriod in
                    if !userOverrodeTeacher {
                        selectedTeacherId = LernwerkstattIntakeHelpers.suggestIntakeTeacherId(
                            context: context,
                            pupil: selectedPupil,
                            period: newPeriod,
                            currentTeacherId: selectedTeacherId
                        )
                    }
                }
            }
            .frame(maxWidth: .infinity)

            VStack(alignment: .leading, spacing: 6) {
                Text("GESENDET VON")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.secondary)
                Picker("Gesendet von", selection: Binding(
                    get: { selectedTeacherId ?? context?.defaultSenderTeacherId ?? context?.teachers.first?.id ?? 0 },
                    set: { newId in
                        selectedTeacherId = newId
                        userOverrodeTeacher = true
                    }
                )) {
                    ForEach(context?.teachers ?? []) { teacher in
                        Text("\(teacher.shortName) · \(teacher.fullName)").tag(teacher.id)
                    }
                }
                .pickerStyle(.menu)
                .disabled(context?.canSelectSender == false)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(cardBg, in: RoundedRectangle(cornerRadius: 10))
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(cardBorder, lineWidth: 1)
                )
            }
            .frame(maxWidth: .infinity)
        }
    }

    private var kindSelector: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("ART")
                .font(.caption2.weight(.bold))
                .foregroundStyle(.secondary)
            HStack(spacing: 8) {
                kindChip(title: "Time-Out", icon: "clock.fill", value: "timeout", color: .orange)
                kindChip(title: "Cool-Down", icon: "snowflake", value: "cooldown", color: .cyan)
            }
        }
    }

    private func kindChip(title: String, icon: String, value: String, color: Color) -> some View {
        let isSelected = kind == value
        return Button {
            if kind != value {
                kind = value
                selectedTagId = nil
                submitError = nil
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.caption.weight(.bold))
                Text(title)
                    .font(.subheadline.weight(.semibold))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .background(isSelected ? color.opacity(0.22) : cardBg, in: RoundedRectangle(cornerRadius: 12))
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .stroke(isSelected ? color : cardBorder, lineWidth: isSelected ? 1.5 : 1)
            )
            .foregroundStyle(isSelected ? color : .secondary)
        }
        .buttonStyle(.plain)
    }

    private var behaviorTagSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("VERHALTENS-TAG (OPTIONAL)")
                .font(.caption2.weight(.bold))
                .foregroundStyle(.secondary)

            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 8)], spacing: 8) {
                ForEach(relevantTags) { tag in
                    let isSelected = selectedTagId == tag.id
                    Button {
                        selectedTagId = isSelected ? nil : tag.id
                    } label: {
                        Text(tag.label)
                            .font(.caption.weight(.semibold))
                            .lineLimit(2)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(
                                isSelected ? accentColor.opacity(0.22) : cardBg,
                                in: RoundedRectangle(cornerRadius: 10)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(isSelected ? accentColor : cardBorder, lineWidth: isSelected ? 1.5 : 1)
                            )
                            .foregroundStyle(isSelected ? accentColor : .primary)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var taskAssignmentSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(
                kind == "cooldown"
                    ? "NOTIZ (OPTIONAL)"
                    : (selectedTagId == nil ? "ARBEITSAUFTRAG / GRUND (PFLICHT OHNE TAG)" : "ARBEITSAUFTRAG / GRUND (OPTIONAL)")
            )
            .font(.caption2.weight(.bold))
            .foregroundStyle(.secondary)

            TextField(
                kind == "cooldown"
                    ? "Optionale Notiz zum Cool-Down…"
                    : "z. B. Buch S. 42 Nr. 1–4 fertigstellen",
                text: $taskAssignment,
                axis: .vertical
            )
            .lineLimit(3...5)
            .padding(12)
            .background(cardBg, in: RoundedRectangle(cornerRadius: 12))
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .stroke(cardBorder, lineWidth: 1)
            )
            .foregroundStyle(.white)
        }
    }

    private var immediateArrivalToggleCard: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Sofort als angekommen markieren")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white)
                Text("Schüler*in ist bereits in der Lernwerkstatt")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            Toggle("", isOn: $markArrivedImmediately)
                .labelsHidden()
                .tint(.green)
        }
        .padding(12)
        .background(
            (markArrivedImmediately ? Color.green.opacity(0.14) : cardBg),
            in: RoundedRectangle(cornerRadius: 12)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(markArrivedImmediately ? Color.green.opacity(0.35) : cardBorder, lineWidth: 1)
        )
    }

    private var stickyActionBar: some View {
        HStack(spacing: 10) {
            Button("Abbrechen") {
                dismiss()
            }
            .buttonStyle(.bordered)
            .tint(.gray)
            .disabled(isSubmitting)

            Button {
                Task { await handlePrimarySubmitTap() }
            } label: {
                HStack(spacing: 6) {
                    if isSubmitting {
                        ProgressView()
                            .tint(.white)
                    }
                    Text(kind == "cooldown" ? "Cool-Down eintragen" : "Time-Out eintragen")
                        .font(.subheadline.weight(.bold))
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 4)
            }
            .buttonStyle(.borderedProminent)
            .tint(accentColor)
            .disabled(!canSubmit)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Color(red: 0.05, green: 0.07, blue: 0.12))
        .overlay(alignment: .top) {
            Divider().overlay(Color.white.opacity(0.10))
        }
    }

    // MARK: - Helpers & Networking

    private func timetableMatchText(_ lesson: TimeoutIntakeLesson) -> String {
        let roomSuffix = (lesson.room?.isEmpty == false) ? " · Raum \(lesson.room!)" : ""
        return "Stundenplan (\(lesson.period). Std.): \(lesson.subjectName) · \(lesson.teacherName) (\(lesson.teacherShort))\(roomSuffix)"
    }

    private func loadContext() async {
        isLoadingContext = true
        contextError = nil
        defer { isLoadingContext = false }
        do {
            let loaded = try await api.getTimeoutIntakeContext()
            self.context = loaded
            let clampedPeriod = max(1, min(10, loaded.currentPeriod > 0 ? loaded.currentPeriod : 1))
            self.selectedPeriod = clampedPeriod
            self.selectedTeacherId = loaded.defaultSenderTeacherId ?? loaded.teachers.first?.id
        } catch {
            self.contextError = error.localizedDescription
        }
    }

    private func selectPupil(_ pupil: TimeoutIntakePupil) {
        selectedPupil = pupil
        submitError = nil
        userOverrodeTeacher = false
        selectedTeacherId = LernwerkstattIntakeHelpers.suggestIntakeTeacherId(
            context: context,
            pupil: pupil,
            period: selectedPeriod,
            currentTeacherId: selectedTeacherId
        )
        Task { await checkSameDayIncidents(for: pupil) }
    }

    private func checkSameDayIncidents(for pupil: TimeoutIntakePupil) async {
        isLoadingSameDay = true
        defer { isLoadingSameDay = false }
        do {
            let res = try await api.getPupilDayTimeouts(pupilId: pupil.id, date: context?.date)
            if selectedPupil?.id == pupil.id {
                sameDayIncidents = res.incidents
            }
        } catch {
            // Non-blocking: server-side 409 check remains authoritative
        }
    }

    private func handlePrimarySubmitTap() async {
        guard let pupil = selectedPupil else { return }
        if kind == "timeout" && !sameDayIncidents.isEmpty {
            duplicatePrompt = LernwerkstattIntakeHelpers.formatSameDayIncidentsPrompt(
                pupilName: pupil.fullName,
                dateStr: context?.date,
                incidents: sameDayIncidents
            )
            return
        }
        await submit(confirmDuplicateDay: false)
    }

    private func submit(confirmDuplicateDay: Bool) async {
        guard let pupil = selectedPupil else { return }
        isSubmitting = true
        submitError = nil
        defer { isSubmitting = false }

        let trimmedTask = taskAssignment.trimmingCharacters(in: .whitespacesAndNewlines)
        let senderId = context?.canSelectSender == true ? selectedTeacherId : nil

        do {
            if kind == "cooldown" {
                try await api.sendToCooldown(
                    pupilId: pupil.id,
                    classId: pupil.classId,
                    note: trimmedTask.isEmpty ? nil : trimmedTask,
                    tagId: selectedTagId,
                    sentByTeacherId: senderId,
                    arrived: markArrivedImmediately,
                    pupilName: pupil.fullName,
                    className: pupil.className,
                    enqueueOffline: false
                )
            } else {
                try await api.sendToTimeout(
                    pupilId: pupil.id,
                    classId: pupil.classId,
                    taskAssignment: trimmedTask,
                    tagId: selectedTagId,
                    sentByTeacherId: senderId,
                    arrived: markArrivedImmediately,
                    confirmDuplicateDay: confirmDuplicateDay ? true : nil,
                    pupilName: pupil.fullName,
                    className: pupil.className,
                    enqueueOffline: false
                )
            }
            Haptics.notify(.success)
            onCreated()
            dismiss()
        } catch let apiError as APIError {
            if case .serverError(let status, _, let code, let existingIncidents) = apiError,
               status == 409,
               code == "TIMEOUT_SAME_DAY_EXISTS" {
                if !existingIncidents.isEmpty {
                    sameDayIncidents = existingIncidents
                }
                duplicatePrompt = LernwerkstattIntakeHelpers.formatSameDayIncidentsPrompt(
                    pupilName: pupil.fullName,
                    dateStr: context?.date,
                    incidents: existingIncidents.isEmpty ? sameDayIncidents : existingIncidents
                )
            } else {
                Haptics.notify(.error)
                submitError = apiError.errorDescription ?? "Eintrag konnte nicht gespeichert werden."
            }
        } catch {
            Haptics.notify(.error)
            submitError = error.localizedDescription
        }
    }
}
