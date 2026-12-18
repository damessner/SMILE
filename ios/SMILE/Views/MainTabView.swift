import SwiftUI

struct MainTabView: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.scenePhase) private var scenePhase
    let user: User

    @State private var selectedTab: AppTab = .schulalltag
    @State private var activeTimeoutCount: Int = 0
    @State private var showAccountSheet = false
    @State private var showWhatsNew = false
    @State private var showOutboxSheet = false

    enum AppTab: Hashable {
        case schulalltag
        case lernwerkstatt
        case statistik
    }

    var body: some View {
        TabView(selection: $selectedTab) {
            NavigationStack {
                SchulalltagView(
                    user: user,
                    onActiveCountChanged: { count in activeTimeoutCount = count }
                )
                .toolbar { accountToolbarItem }
            }
            .tabItem {
                Label("Schulalltag", systemImage: "person.3.sequence.fill")
            }
            .tag(AppTab.schulalltag)

            NavigationStack {
                LernwerkstattView(
                    isReadOnly: user.viewAs == true,
                    onActiveCountChanged: { count in activeTimeoutCount = count }
                )
                .toolbar { accountToolbarItem }
            }
            .tabItem {
                Label("Lernwerkstatt", systemImage: "clock.badge.exclamationmark")
            }
            .badge(activeTimeoutCount > 0 ? activeTimeoutCount : 0)
            .tag(AppTab.lernwerkstatt)

            NavigationStack {
                SchoolStatisticsView(user: user)
                    .toolbar { accountToolbarItem }
            }
            .tabItem {
                Label("Schulstatistik", systemImage: "chart.bar.xaxis")
            }
            .tag(AppTab.statistik)

        }
        .safeAreaInset(edge: .top) {
            if user.viewAs == true {
                HStack(spacing: 8) {
                    Image(systemName: "eye.fill")
                    Text("Ansicht als \(user.actUsername ?? user.username) — schreibgeschützt.")
                        .font(.caption.weight(.semibold))
                    Spacer()
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(Color.orange.opacity(0.30))
            }
        }
        .sheet(isPresented: $showAccountSheet) {
            AccountSheetView(user: user)
                .environmentObject(api)
        }
        .sheet(isPresented: $showWhatsNew) {
            WhatsNewSheet()
        }
        .sheet(isPresented: $showOutboxSheet) {
            OutboxQueueSheet(outbox: api.outbox)
        }
        .task {
            if user.viewAs != true, !ReleaseNotesStore.hasSeen(username: user.username) {
                ReleaseNotesStore.markSeen(username: user.username)
                showWhatsNew = true
            }
            await refreshActiveBadge()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                if Task.isCancelled { break }
                await refreshActiveBadge()
            }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .active {
                Task {
                    await api.flushOutbox()
                    await refreshActiveBadge()
                }
            }
        }
    }

    @ToolbarContentBuilder
    private var accountToolbarItem: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            OutboxStatusPill(outbox: api.outbox) {
                showOutboxSheet = true
            }
        }
        ToolbarItem(placement: .topBarTrailing) {
            Button {
                showAccountSheet = true
            } label: {
                HStack(spacing: 6) {
                    Circle()
                        .fill(Color.blue.opacity(0.25))
                        .frame(width: 28, height: 28)
                        .overlay(
                            Text(user.shortBadge.prefix(3))
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(.blue)
                        )
                    Text(user.shortBadge)
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.primary)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(Color.white.opacity(0.06), in: Capsule())
            }
        }
    }

    private func refreshActiveBadge() async {
        if let active = try? await api.getActiveTimeouts() {
            activeTimeoutCount = active.count
        }
    }
}

struct AccountSheetView: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss
    let user: User

    @State private var hasSavedCredentials = KeychainBiometricsService.hasSavedCredentials

    var body: some View {
        NavigationStack {
            List {
                Section("Angemeldetes Konto") {
                    LabeledContent("Name", value: user.displayName)
                    LabeledContent("Kürzel / Login", value: user.shortBadge)
                    LabeledContent("Rolle", value: roleLabel(user.role))
                    LabeledContent("Server", value: api.isDemoMode ? "Demo-Modus (Offline)" : api.baseURL)
                }

                Section("Über SMILE") {
                    LabeledContent("App-Version", value: AppReleases.bundleVersion)
                    NavigationLink("Versionsverlauf") {
                        ReleaseHistoryList()
                            .navigationTitle("Versionsverlauf")
                            .navigationBarTitleDisplayMode(.inline)
                    }
                }

                Section("Sicherheit") {
                    if hasSavedCredentials {
                        Button(role: .destructive) {
                            KeychainBiometricsService.clear()
                            hasSavedCredentials = false
                            Haptics.notify(.warning)
                        } label: {
                            Label("Gespeicherte Face ID / Touch ID Daten löschen", systemImage: "faceid")
                        }
                    }
                }

                Section {
                    Button(role: .destructive) {
                        Task {
                            await api.logout()
                            dismiss()
                        }
                    } label: {
                        HStack {
                            Spacer()
                            Label("Abmelden", systemImage: "rectangle.portrait.and.arrow.right")
                                .fontWeight(.bold)
                            Spacer()
                        }
                    }
                }
            }
            .navigationTitle("Konto")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear {
            hasSavedCredentials = KeychainBiometricsService.hasSavedCredentials
        }
    }

    private func roleLabel(_ role: String) -> String {
        switch role {
        case "admin": return "Administrator"
        case "head_teacher": return "Schulleitung"
        case "teacher": return "Lehrperson"
        default: return role
        }
    }
}

private struct OutboxStatusPill: View {
    @ObservedObject var outbox: OfflineOutboxStore
    let onTap: () -> Void

    private var hasFailures: Bool { outbox.failedCount > 0 }

    private var foregroundTint: Color {
        hasFailures
            ? Color(red: 0.99, green: 0.65, blue: 0.65)
            : Color(red: 0.98, green: 0.75, blue: 0.14)
    }

    private var backgroundTint: Color {
        hasFailures ? Color.red.opacity(0.22) : Color.orange.opacity(0.18)
    }

    private var strokeTint: Color {
        hasFailures ? Color.red.opacity(0.55) : Color.orange.opacity(0.45)
    }

    private var statusText: String {
        if outbox.isFlushing {
            return "Synchronisiere…"
        }
        if hasFailures {
            return "\(outbox.failedCount) fehlgeschlagen"
        }
        return "\(outbox.pendingCount) ausstehend"
    }

    var body: some View {
        if outbox.pendingCount > 0 || outbox.failedCount > 0 || outbox.isFlushing {
            Button(action: onTap) {
                HStack(spacing: 5) {
                    if outbox.isFlushing {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(foregroundTint)
                    } else {
                        Image(systemName: hasFailures ? "exclamationmark.circle.fill" : "arrow.triangle.2.circlepath")
                            .font(.caption2.weight(.bold))
                    }
                    Text(statusText)
                        .font(.caption2.weight(.bold))
                }
                .foregroundStyle(foregroundTint)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(backgroundTint, in: Capsule())
                .overlay(
                    Capsule()
                        .stroke(strokeTint, lineWidth: 1)
                )
            }
            .buttonStyle(.plain)
            .accessibilityLabel(
                hasFailures
                    ? "Fehlgeschlagene Offline-Änderungen anzeigen"
                    : "Offline-Warteschlange anzeigen"
            )
        }
    }
}

struct OutboxQueueSheet: View {
    @ObservedObject var outbox: OfflineOutboxStore
    @Environment(\.dismiss) private var dismiss

    private static let timestampFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "de_AT")
        formatter.dateFormat = "dd.MM.yyyy, HH:mm"
        return formatter
    }()

    var body: some View {
        NavigationStack {
            List {
                if !outbox.failedEntries.isEmpty || !outbox.pendingEntries.isEmpty {
                    Section {
                        if !outbox.failedEntries.isEmpty {
                            Button {
                                Task { await outbox.retryAllFailed() }
                            } label: {
                                Label("Alle erneut senden", systemImage: "arrow.clockwise")
                                    .fontWeight(.semibold)
                            }
                            .disabled(outbox.isFlushing)
                        }
                        if !outbox.pendingEntries.isEmpty {
                            Button {
                                Task { await outbox.flush() }
                            } label: {
                                Label(
                                    outbox.isFlushing ? "Synchronisiere…" : "Jetzt synchronisieren",
                                    systemImage: "arrow.triangle.2.circlepath"
                                )
                                .fontWeight(.semibold)
                            }
                            .disabled(outbox.isFlushing)
                        }
                    }
                }

                if !outbox.failedEntries.isEmpty {
                    Section("Fehlgeschlagen (\(outbox.failedEntries.count))") {
                        ForEach(outbox.failedEntries) { entry in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(alignment: .firstTextBaseline) {
                                    Image(systemName: "exclamationmark.circle.fill")
                                        .foregroundStyle(.red)
                                    Text(entry.displayLabel)
                                        .font(.subheadline.weight(.semibold))
                                    Spacer()
                                    Text(Self.timestampFormatter.string(from: entry.createdAt))
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }

                                Text(entry.lastError ?? "Eintrag konnte nicht gesendet werden.")
                                    .font(.caption)
                                    .foregroundStyle(.red)

                                HStack(spacing: 12) {
                                    Button {
                                        Task { await outbox.retry(id: entry.id) }
                                    } label: {
                                        Label("Erneut senden", systemImage: "arrow.clockwise")
                                            .font(.caption.weight(.semibold))
                                    }
                                    .buttonStyle(.borderedProminent)
                                    .tint(.blue)
                                    .controlSize(.small)
                                    .disabled(outbox.isFlushing)

                                    Button(role: .destructive) {
                                        outbox.discard(id: entry.id)
                                    } label: {
                                        Label("Verwerfen", systemImage: "trash")
                                            .font(.caption.weight(.semibold))
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }

                if !outbox.pendingEntries.isEmpty {
                    Section("Ausstehend (\(outbox.pendingEntries.count))") {
                        ForEach(outbox.pendingEntries) { entry in
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(entry.displayLabel)
                                        .font(.subheadline.weight(.semibold))
                                    HStack(spacing: 6) {
                                        Text(Self.timestampFormatter.string(from: entry.createdAt))
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                        if entry.status == .sending {
                                            Text("· Wird gesendet…")
                                                .font(.caption2.weight(.semibold))
                                                .foregroundStyle(.orange)
                                        }
                                    }
                                }
                                Spacer()
                                Button("Verwerfen", role: .destructive) {
                                    outbox.discard(id: entry.id)
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                                .disabled(entry.status == .sending)
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }

                if outbox.failedEntries.isEmpty && outbox.pendingEntries.isEmpty {
                    Section {
                        VStack(spacing: 8) {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.title2)
                                .foregroundStyle(.green)
                            Text("Alle Änderungen wurden synchronisiert.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 16)
                    }
                }
            }
            .navigationTitle("Offline-Warteschlange")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
