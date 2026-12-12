import SwiftUI

struct LernwerkstattView: View {
    @EnvironmentObject var api: APIClient
    @EnvironmentObject var outbox: OfflineOutboxStore
    var isReadOnly: Bool = false
    var onActiveCountChanged: (Int) -> Void

    @State private var activeItems: [TimeoutIncident] = []
    @State private var historyItems: [TimeoutIncident] = []
    @State private var showHistory = false
    @State private var isLoading = false
    @State private var errorMessage: String?

    @State private var resolvingItem: TimeoutIncident?
    @State private var noShowItem: TimeoutIncident?
    @State private var resolutionNote = ""
    @State private var resolveError: String?
    @State private var isResolving = false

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
                    Text("Verlauf (\(historyItems.count))").tag(true)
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
                }
            }
            .padding()
            .background(Color(red: 0.05, green: 0.07, blue: 0.12))

            let items = showHistory ? historyItems : (inTransitItems + inRoomItems)

            if let error = errorMessage, !items.isEmpty {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .padding(8)
            }
            if isLoading && items.isEmpty {
                Spacer()
                ProgressView("Lernwerkstatt wird geladen…")
                Spacer()
            } else if items.isEmpty, let error = errorMessage {
                ContentUnavailableView {
                    Label("Lernwerkstatt konnte nicht geladen werden", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error)
                } actions: {
                    Button("Erneut versuchen") {
                        Task { await loadData() }
                    }
                    .buttonStyle(.borderedProminent)
                }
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
                            .disabled(isResolving)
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
                            .disabled(isResolving)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button {
                            Task {
                                await completeResolve(item)
                            }
                        } label: {
                            if isResolving {
                                ProgressView()
                            } else {
                                Text("Abschließen")
                                    .fontWeight(.bold)
                            }
                        }
                        .disabled(isResolving)
                    }
                }
            }
            .interactiveDismissDisabled(isResolving)
            .presentationDetents([.medium])
        }
        .onChange(of: outbox.syncRevision) { _, newRevision in
            if newRevision > 0 {
                Task { await loadData() }
            }
        }
        .task {
            await loadData()
        }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                guard !Task.isCancelled else { break }
                await loadData()
            }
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
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        do {
            async let activeReq = api.getActiveTimeouts()
            async let historyReq = try? api.getTimeoutHistory()

            let (active, history) = try await (activeReq, historyReq)
            self.activeItems = active
            self.historyItems = history ?? []
            onActiveCountChanged(active.count)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func completeCheckIn(_ item: TimeoutIncident) async {
        errorMessage = nil
        do {
            try await api.checkInTimeout(id: item.id)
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
            try await api.markTimeoutNoShow(id: item.id)
            Haptics.notify(.success)
            noShowItem = nil
            await loadData()
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func completeResolve(_ item: TimeoutIncident) async {
        guard !isResolving else { return }
        isResolving = true
        resolveError = nil
        defer { isResolving = false }

        do {
            let outcome = try await api.resolveTimeout(
                id: item.id,
                resolutionNote: resolutionNote,
                pupilName: item.pupil_name
            )
            Haptics.notify(.success)
            resolvingItem = nil
            if outcome == .sent {
                await loadData()
            }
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
