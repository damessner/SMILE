import SwiftUI

struct MainTabView: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.scenePhase) private var scenePhase
    let user: User

    @State private var selectedTab: AppTab = .schulalltag
    @State private var activeTimeoutCount: Int = 0
    @State private var schulalltagRefreshTick: Int = 0
    @State private var lernwerkstattRefreshTick: Int = 0
    @State private var showAccountSheet = false
    @State private var showWhatsNew = false

    enum AppTab: Hashable {
        case schulalltag
        case lernwerkstatt
        case statistik
    }

    struct PollingKey: Equatable {
        let isActive: Bool
        let selectedTab: AppTab
    }

    var body: some View {
        TabView(selection: $selectedTab) {
            NavigationStack {
                SchulalltagView(
                    user: user,
                    refreshTick: schulalltagRefreshTick,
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
                    refreshTick: lernwerkstattRefreshTick,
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
        .task {
            if user.viewAs != true, !ReleaseNotesStore.hasSeen(username: user.username) {
                ReleaseNotesStore.markSeen(username: user.username)
                showWhatsNew = true
            }
        }
        .task(id: PollingKey(isActive: scenePhase == .active, selectedTab: selectedTab)) {
            await MainTabPollingScheduler.runPollingLoop(
                isActive: scenePhase == .active,
                selectedTab: selectedTab
            ) { tab in
                await dispatchRefresh(for: tab)
            }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .active {
                Task {
                    let previousFlush = api.outbox.lastFlushedAt
                    await api.flushOutbox()
                    let didFlushOutbox = api.outbox.lastFlushedAt != previousFlush
                    if !(didFlushOutbox && selectedTab == .schulalltag) {
                        await dispatchRefresh(for: selectedTab)
                    }
                }
            }
        }
    }

    @ToolbarContentBuilder
    private var accountToolbarItem: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            OutboxStatusPill(outbox: api.outbox)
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

    private func dispatchRefresh(for tab: AppTab) async {
        await MainTabPollingScheduler.dispatchTick(
            for: tab,
            onSchulalltag: { schulalltagRefreshTick += 1 },
            onLernwerkstatt: { lernwerkstattRefreshTick += 1 },
            onStatistik: { await refreshActiveBadge() }
        )
    }

    private func refreshActiveBadge() async {
        if let active = try? await api.getActiveTimeouts() {
            activeTimeoutCount = active.count
        }
    }
}

@MainActor
enum MainTabPollingScheduler {
    static func dispatchTick(
        for tab: MainTabView.AppTab,
        onSchulalltag: () -> Void,
        onLernwerkstatt: () -> Void,
        onStatistik: () async -> Void
    ) async {
        switch tab {
        case .schulalltag:
            onSchulalltag()
        case .lernwerkstatt:
            onLernwerkstatt()
        case .statistik:
            await onStatistik()
        }
    }

    static func runPollingLoop(
        isActive: Bool,
        selectedTab: MainTabView.AppTab,
        sleep: () async -> Void = {
            try? await Task.sleep(for: .seconds(30))
        },
        onTick: (MainTabView.AppTab) async -> Void
    ) async {
        guard isActive else { return }
        while !Task.isCancelled {
            await sleep()
            guard !Task.isCancelled else { break }
            await onTick(selectedTab)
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

    var body: some View {
        if outbox.pendingCount > 0 || outbox.isFlushing {
            Button {
                Task { await outbox.flush() }
            } label: {
                HStack(spacing: 5) {
                    if outbox.isFlushing {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(.orange)
                    } else {
                        Image(systemName: "arrow.triangle.2.circlepath")
                            .font(.caption2.weight(.bold))
                    }
                    Text(outbox.isFlushing ? "Synchronisiere…" : "\(outbox.pendingCount) ausstehend")
                        .font(.caption2.weight(.bold))
                }
                .foregroundStyle(Color(red: 0.98, green: 0.75, blue: 0.14))
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Color.orange.opacity(0.18), in: Capsule())
                .overlay(
                    Capsule()
                        .stroke(Color.orange.opacity(0.45), lineWidth: 1)
                )
            }
            .buttonStyle(.plain)
            .disabled(outbox.isFlushing)
            .accessibilityLabel("Ausstehende Offline-Änderungen synchronisieren")
        }
    }
}
