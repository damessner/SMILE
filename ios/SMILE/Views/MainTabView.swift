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
            OfflineOutboxSheetView(outbox: api.outbox)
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

    var body: some View {
        if outbox.totalCount > 0 || outbox.isFlushing {
            let hasFailed = outbox.failedCount > 0
            let foreground = hasFailed
                ? Color(red: 1.0, green: 0.71, blue: 0.67)
                : Color(red: 0.98, green: 0.75, blue: 0.14)
            let background = hasFailed
                ? Color(red: 0.58, green: 0.0, blue: 0.04).opacity(0.45)
                : Color.orange.opacity(0.18)
            let stroke = hasFailed
                ? Color(red: 1.0, green: 0.71, blue: 0.67).opacity(0.55)
                : Color.orange.opacity(0.45)
            let labelText: String = {
                if outbox.isFlushing {
                    return "Synchronisiere…"
                }
                if hasFailed && outbox.pendingCount > 0 {
                    return "\(outbox.failedCount) fehlgeschl. · \(outbox.pendingCount)"
                }
                if hasFailed {
                    return "\(outbox.failedCount) fehlgeschlagen"
                }
                return "\(outbox.pendingCount) ausstehend"
            }()

            Button(action: onTap) {
                HStack(spacing: 5) {
                    if outbox.isFlushing {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(foreground)
                    } else {
                        Image(systemName: hasFailed ? "exclamationmark.circle.fill" : "arrow.triangle.2.circlepath")
                            .font(.caption2.weight(.bold))
                    }
                    Text(labelText)
                        .font(.caption2.weight(.bold))
                }
                .foregroundStyle(foreground)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(background, in: Capsule())
                .overlay(
                    Capsule()
                        .stroke(stroke, lineWidth: 1)
                )
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Offline-Warteschlange öffnen")
        }
    }
}
