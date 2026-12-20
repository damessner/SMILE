import SwiftUI

struct MainTabView: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.scenePhase) private var scenePhase
    let user: User

    @StateObject private var liveSync = LiveSyncClient(api: APIClient.shared)
    @State private var selectedTab: AppTab = .schulalltag
    @State private var selectedClassId: Int?
    @State private var activeTimeoutCount: Int = 0
    @State private var pendingEscalationCount: Int = 0
    @State private var escalationsForbidden = false
    @State private var showEscalationsSheet = false
    @State private var schulalltagRefreshTick: Int = 0
    @State private var lernwerkstattRefreshTick: Int = 0
    @State private var showAccountSheet = false
    @State private var accountInitialRoute: AccountSettingsRoute? = nil
    @State private var showWhatsNew = false
    @State private var showOutboxSheet = false

    private var canShowEscalations: Bool {
        (user.isSchoolLeadership || api.isDemoMode) && !escalationsForbidden
    }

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
                    onActiveCountChanged: { count in activeTimeoutCount = count },
                    onSelectedClassChanged: { classId in
                        selectedClassId = classId
                        liveSync.updateSelectedClass(classId)
                    },
                    onOpenWebUntisSettings: {
                        if AccountSettingsValidation.canAccessStaffSettings(user) {
                            accountInitialRoute = .webUntis
                            showAccountSheet = true
                        }
                    }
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
            VStack(spacing: 0) {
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
                if let alert = liveSync.currentAlert {
                    LiveSyncAlertBannerView(alert: alert) {
                        liveSync.dismissAlert()
                    }
                    .transition(.move(edge: .top).combined(with: .opacity))
                }
            }
            .animation(.easeInOut(duration: 0.2), value: liveSync.currentAlert?.id)
        }
        .sheet(isPresented: $showEscalationsSheet) {
            EscalationsSheet(
                isReadOnly: user.viewAs == true,
                readOnlyUsername: user.actUsername ?? user.username,
                onPendingCountChanged: { count in
                    pendingEscalationCount = count
                },
                onForbidden: {
                    escalationsForbidden = true
                    pendingEscalationCount = 0
                }
            )
            .environmentObject(api)
        }
        .sheet(isPresented: $showAccountSheet, onDismiss: {
            accountInitialRoute = nil
        }) {
            AccountSheetView(
                user: user,
                initialRoute: accountInitialRoute,
                onWebUntisConnectionChanged: {
                    schulalltagRefreshTick += 1
                },
                onBeforeLogout: { liveSync.stop() }
            )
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
            liveSync.start(user: user, selectedClassId: selectedClassId)
            await liveSync.reconcileMissedNoShows(user: user, selectedClassId: selectedClassId)
            await refreshActiveBadge()
        }
        .task(id: PollingKey(isActive: scenePhase == .active, selectedTab: selectedTab)) {
            await MainTabPollingScheduler.runPollingLoop(
                isActive: scenePhase == .active,
                selectedTab: selectedTab
            ) { tab in
                await dispatchRefresh(for: tab)
            }
        }
        .onChange(of: liveSync.timeoutRefreshTick) { _, _ in
            Task {
                await refreshActiveBadge()
            }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .active {
                liveSync.start(user: user, selectedClassId: selectedClassId)
                Task {
                    let previousFlush = api.outbox.lastFlushedAt
                    await api.flushOutbox()
                    let didFlushOutbox = api.outbox.lastFlushedAt != previousFlush
                    if !(didFlushOutbox && selectedTab == .schulalltag) {
                        await dispatchRefresh(for: selectedTab)
                    }
                    await refreshActiveBadge()
                    await liveSync.reconcileMissedNoShows(user: user, selectedClassId: selectedClassId)
                }
            } else {
                liveSync.stop()
            }
        }
        .onDisappear {
            liveSync.stop()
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
            HStack(spacing: 8) {
                if canShowEscalations {
                    Button {
                        showEscalationsSheet = true
                    } label: {
                        HStack(spacing: 5) {
                            Text("Mahnungen")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(Color(red: 1.0, green: 0.85, blue: 0.84))
                            if pendingEscalationCount > 0 {
                                Text("\(pendingEscalationCount)")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(Color(red: 0.36, green: 0.0, blue: 0.03))
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1)
                                    .background(Color(red: 1.0, green: 0.33, blue: 0.32), in: Capsule())
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(Color(red: 0.58, green: 0.0, blue: 0.04), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Mahnungen öffnen, \(pendingEscalationCount) offen")
                }

                Button {
                    accountInitialRoute = nil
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
        if canShowEscalations {
            do {
                let res = try await api.getTimeoutEscalations()
                pendingEscalationCount = res.totalPendingCount
            } catch let apiError as APIError {
                if case .serverError(let status, _, _) = apiError, status == 403 {
                    escalationsForbidden = true
                    pendingEscalationCount = 0
                }
            } catch {
                // Keep previous badge on transient network errors
            }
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
    var initialRoute: AccountSettingsRoute? = nil
    var onWebUntisConnectionChanged: () -> Void = {}
    var onBeforeLogout: () -> Void = {}

    @State private var path: [AccountSettingsRoute] = []
    @State private var hasAppliedInitialRoute = false
    @State private var hasSavedCredentials = KeychainBiometricsService.hasSavedCredentials
    @State private var webUntisStatus: WebUntisStatusResponse?
    @State private var webUntisAccount: WebUntisAccountResponse?
    @State private var webUntisOutbox: WebUntisOutboxResponse = .empty
    @State private var autoSyncCards: Bool = false
    @State private var isSavingAutoSync = false
    @State private var notificationsSummary: NotificationPreferencesResponse?
    @State private var isLoadingSummary = false
    @State private var hubErrorMessage: String?

    private var activeUser: User { api.currentUser ?? user }
    private var isStaff: Bool { AccountSettingsValidation.canAccessStaffSettings(activeUser) }
    private var canMutateStaff: Bool {
        AccountSettingsValidation.canMutateStaffSettings(activeUser, isDemoMode: api.isDemoMode)
    }

    private var webUntisSummaryText: String {
        if api.isDemoMode { return "Demo-Modus (offline)" }
        if let linked = webUntisAccount?.account, webUntisAccount?.connected == true {
            let parts = [linked.school, linked.teacherShort ?? linked.username]
                .compactMap { $0?.isEmpty == false ? $0 : nil }
            return parts.isEmpty ? "Verbunden" : "Verbunden (\(parts.joined(separator: " · ")))"
        }
        if let status = webUntisStatus, status.connected {
            if status.account == "service" {
                let school = status.school?.isEmpty == false ? " (\(status.school!))" : ""
                return "Dienstkonto aktiv\(school)"
            }
            let parts = [status.school, status.teacherShort]
                .compactMap { $0?.isEmpty == false ? $0 : nil }
            return parts.isEmpty ? "Verbunden" : "Verbunden (\(parts.joined(separator: " · ")))"
        }
        return isLoadingSummary ? "Wird geladen…" : "Nicht verbunden"
    }

    private var isWebUntisConnected: Bool {
        webUntisAccount?.connected == true || webUntisStatus?.connected == true
    }

    private var notificationsSummaryText: String {
        if api.isDemoMode { return "Im Demo-Modus deaktiviert" }
        guard let summary = notificationsSummary else {
            return isLoadingSummary ? "Wird geladen…" : "Nicht konfiguriert"
        }
        let activeCount = summary.classes.filter(\.hasAnyFlag).count
        guard activeCount > 0 else { return "Keine aktiven Benachrichtigungen" }
        let hasWeekly = summary.classes.contains(where: \.weeklyDigest)
        let email = summary.email.trimmingCharacters(in: .whitespacesAndNewlines)
        if hasWeekly && !email.isEmpty {
            return "\(activeCount) Klassen aktiv · Wochenbericht an \(email)"
        }
        if !email.isEmpty {
            return "\(activeCount) Klassen aktiv · \(email)"
        }
        return "\(activeCount) Klassen aktiv"
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if api.isDemoMode {
                    Section {
                        Label(
                            "Demo-Modus: Live-Änderungen für WebUntis, Benachrichtigungen und Sicherheit sind deaktiviert.",
                            systemImage: "info.circle"
                        )
                        .font(.footnote)
                        .foregroundStyle(.orange)
                    }
                } else if activeUser.viewAs == true {
                    Section {
                        Label(
                            "Ansicht als \(activeUser.actUsername ?? activeUser.username) — Konto-Einstellungen sind schreibgeschützt.",
                            systemImage: "eye.fill"
                        )
                        .font(.footnote)
                        .foregroundStyle(.orange)
                    }
                }

                if let hubErrorMessage {
                    Section {
                        Text(hubErrorMessage)
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                }

                Section("Angemeldetes Konto") {
                    LabeledContent("Name", value: activeUser.displayName)
                    LabeledContent("Kürzel / Login", value: activeUser.shortBadge)
                    LabeledContent("Rolle", value: roleLabel(activeUser.role))
                    LabeledContent("Server", value: api.isDemoMode ? "Demo-Modus (Offline)" : api.baseURL)
                }

                if isStaff {
                    Section("WebUntis & Sync") {
                        NavigationLink(value: AccountSettingsRoute.webUntis) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("WebUntis-Verbindung")
                                Text(webUntisSummaryText)
                                    .font(.caption)
                                    .foregroundStyle(
                                        api.isDemoMode
                                            ? Color.secondary
                                            : (isWebUntisConnected ? Color.green : Color.orange)
                                    )
                            }
                        }

                        Toggle(
                            "Karten automatisch senden",
                            isOn: Binding(
                                get: { autoSyncCards },
                                set: { newValue in
                                    Task { await updateAutoSync(newValue) }
                                }
                            )
                        )
                        .disabled(!canMutateStaff || isSavingAutoSync)

                        if activeUser.viewAs != true {
                            NavigationLink(value: AccountSettingsRoute.webUntis) {
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack {
                                        Text("Sync-Postausgang")
                                        Spacer()
                                        if !api.isDemoMode && webUntisOutbox.failedCount > 0 {
                                            Text("\(webUntisOutbox.failedCount) fehlgeschlagen")
                                                .font(.caption2.weight(.semibold))
                                                .foregroundStyle(.orange)
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 2)
                                                .background(Color.orange.opacity(0.22), in: Capsule())
                                        } else if !api.isDemoMode && webUntisOutbox.pendingCount > 0 {
                                            Text("\(webUntisOutbox.pendingCount) ausstehend")
                                                .font(.caption2.weight(.semibold))
                                                .foregroundStyle(.orange)
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 2)
                                                .background(Color.orange.opacity(0.22), in: Capsule())
                                        }
                                    }
                                    Text(api.isDemoMode ? "Im Demo-Modus nicht aktiv" : "Klassenbucheinträge prüfen & erneut senden")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }

                    Section("Benachrichtigungen") {
                        NavigationLink(value: AccountSettingsRoute.notifications) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("E-Mail-Benachrichtigungen")
                                Text(notificationsSummaryText)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(2)
                            }
                        }
                    }
                }

                Section("Sicherheit") {
                    if isStaff {
                        NavigationLink(value: AccountSettingsRoute.recoveryEmail) {
                            HStack {
                                Text("Wiederherstellungs-E-Mail")
                                Spacer()
                                Text(activeUser.email?.isEmpty == false ? activeUser.email! : "Nicht hinterlegt")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                    }

                    NavigationLink(value: AccountSettingsRoute.changePassword) {
                        Label("Passwort ändern", systemImage: "lock")
                    }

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

                Section("Über SMILE") {
                    LabeledContent("App-Version", value: AppReleases.bundleVersion)
                    NavigationLink("Versionsverlauf", value: AccountSettingsRoute.releaseHistory)
                }

                Section("Hilfe & Support") {
                    if let manualURL = docURL("SMILE_Benutzerhandbuch.pdf") {
                        Link(destination: manualURL) {
                            Label("Benutzerhandbuch (PDF)", systemImage: "book.closed")
                        }
                    }
                    if let guideURL = docURL("SMILE_Bewertungs_Guide.pdf") {
                        Link(destination: guideURL) {
                            Label("Bewertungs-Guide (PDF)", systemImage: "checklist")
                        }
                    }
                    if let supportURL = docURL("support.html") {
                        Link(destination: supportURL) {
                            Label("FAQ & Support-Seite", systemImage: "questionmark.circle")
                        }
                    }
                    if let mailURL = URL(string: "mailto:smile@ms-telfs.at") {
                        Link(destination: mailURL) {
                            Label("Support per E-Mail (smile@ms-telfs.at)", systemImage: "envelope")
                        }
                    }
                }

                Section {
                    Button(role: .destructive) {
                        onBeforeLogout()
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
            .navigationDestination(for: AccountSettingsRoute.self) { route in
                switch route {
                case .webUntis:
                    WebUntisSettingsView(
                        user: activeUser,
                        onConnectionChanged: {
                            onWebUntisConnectionChanged()
                            Task { await loadSummary() }
                        }
                    )
                    .environmentObject(api)
                case .notifications:
                    NotificationSettingsView(user: activeUser)
                        .environmentObject(api)
                case .recoveryEmail:
                    RecoveryEmailView(user: activeUser)
                        .environmentObject(api)
                case .changePassword:
                    ChangePasswordView(
                        user: activeUser,
                        onBiometricsUpdated: {
                            hasSavedCredentials = KeychainBiometricsService.hasSavedCredentials
                        }
                    )
                    .environmentObject(api)
                case .releaseHistory:
                    ReleaseHistoryList()
                        .navigationTitle("Versionsverlauf")
                        .navigationBarTitleDisplayMode(.inline)
                }
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
            }
        }
        .presentationDetents([.large])
        .onAppear {
            hasSavedCredentials = KeychainBiometricsService.hasSavedCredentials
            autoSyncCards = activeUser.webuntisAutoSyncCards ?? false
            if !hasAppliedInitialRoute, let route = initialRoute {
                hasAppliedInitialRoute = true
                path = [route]
            }
        }
        .task {
            await loadSummary()
        }
    }

    private func loadSummary() async {
        autoSyncCards = activeUser.webuntisAutoSyncCards ?? false
        guard isStaff, !api.isDemoMode else { return }
        isLoadingSummary = true
        defer { isLoadingSummary = false }

        if let status = try? await api.getWebUntisStatus() {
            webUntisStatus = status
        }
        if let account = try? await api.getWebUntisAccount() {
            webUntisAccount = account
        }
        if activeUser.viewAs != true, let outbox = try? await api.getWebUntisOutbox() {
            webUntisOutbox = outbox
        }
        if let prefs = try? await api.getNotificationPreferences() {
            notificationsSummary = prefs
        }
    }

    private func updateAutoSync(_ enabled: Bool) async {
        guard canMutateStaff else { return }
        let previous = autoSyncCards
        autoSyncCards = enabled
        isSavingAutoSync = true
        hubErrorMessage = nil
        defer { isSavingAutoSync = false }

        do {
            let res = try await api.setWebUntisAutoSyncCards(enabled: enabled)
            autoSyncCards = res.webuntisAutoSyncCards
            Haptics.notify(.success)
        } catch {
            autoSyncCards = previous
            hubErrorMessage = error.localizedDescription
            Haptics.notify(.error)
        }
    }

    private func docURL(_ filename: String) -> URL? {
        guard !api.isDemoMode,
              let base = APIClient.normalizeServerURL(api.baseURL) else {
            return nil
        }
        return URL(string: "\(base)/docs/\(filename)")
    }

    private func roleLabel(_ role: String) -> String {
        switch role {
        case "admin": return "Administrator"
        case "head_teacher": return "Schulleitung"
        case "teacher": return "Lehrperson"
        case "pupil": return "Schüler*in"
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

private struct LiveSyncAlertBannerView: View {
    let alert: LiveSyncAlert
    let onDismiss: () -> Void

    private var containerColor: Color {
        switch alert.kind {
        case .noShow: return Color(red: 0.58, green: 0.0, blue: 0.04)
        case .resolved: return Color(red: 0.02, green: 0.37, blue: 0.27)
        case .overdue: return Color(red: 0.47, green: 0.21, blue: 0.06)
        }
    }

    private var borderColor: Color {
        switch alert.kind {
        case .noShow: return Color(red: 1.0, green: 0.71, blue: 0.67).opacity(0.35)
        case .resolved: return Color(red: 0.43, green: 0.91, blue: 0.72).opacity(0.35)
        case .overdue: return Color(red: 0.99, green: 0.83, blue: 0.30).opacity(0.35)
        }
    }

    private var textColor: Color {
        switch alert.kind {
        case .noShow: return Color(red: 1.0, green: 0.85, blue: 0.84)
        case .resolved: return Color(red: 0.82, green: 0.98, blue: 0.90)
        case .overdue: return Color(red: 1.0, green: 0.95, blue: 0.78)
        }
    }

    private var iconName: String {
        switch alert.kind {
        case .noShow: return "exclamationmark.triangle.fill"
        case .resolved: return "checkmark.circle.fill"
        case .overdue: return "clock.badge.exclamationmark.fill"
        }
    }

    private var iconColor: Color {
        switch alert.kind {
        case .noShow: return Color(red: 1.0, green: 0.71, blue: 0.67)
        case .resolved: return Color(red: 0.20, green: 0.83, blue: 0.60)
        case .overdue: return Color(red: 0.98, green: 0.75, blue: 0.14)
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: iconName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(iconColor)
                .padding(.top, 2)

            (Text(alert.titlePrefix).fontWeight(.bold) + Text(" \(alert.messageBody)"))
                .font(.footnote)
                .foregroundStyle(textColor)
                .fixedSize(horizontal: false, vertical: true)

            Spacer(minLength: 4)

            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(textColor.opacity(0.85))
                    .frame(width: 28, height: 28)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Warnung schließen")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(containerColor, in: RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(borderColor, lineWidth: 1)
        )
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }
}
