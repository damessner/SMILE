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
                if !api.isDemoMode && (api.isOfflineSession || api.lastCacheTimestamp != nil) {
                    OfflineModeBannerView(cachedAt: api.lastCacheTimestamp)
                }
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
        .sheet(isPresented: $showAccountSheet) {
            AccountSheetView(user: user, onBeforeLogout: { liveSync.stop() })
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
                    if api.isOfflineSession {
                        await api.checkSession()
                    }
                    guard api.isAuthenticated else { return }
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
        .onChange(of: api.outbox.isOnline) { _, isOnline in
            guard isOnline, api.isOfflineSession else { return }
            Task {
                await api.checkSession()
                guard api.isAuthenticated else { return }
                await api.flushOutbox()
                await dispatchRefresh(for: selectedTab)
                await refreshActiveBadge()
            }
        }
        .onDisappear {
            liveSync.stop()
        }
    }

    @ToolbarContentBuilder
    private var accountToolbarItem: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            OutboxStatusPill(
                outbox: api.outbox,
                isOffline: !api.isDemoMode && (api.isOfflineSession || !api.outbox.isOnline)
            ) {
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
    var onBeforeLogout: () -> Void = {}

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
        default: return role
        }
    }
}

private struct OutboxStatusPill: View {
    @ObservedObject var outbox: OfflineOutboxStore
    var isOffline: Bool = false
    let onTap: () -> Void

    var body: some View {
        if outbox.totalCount > 0 || outbox.isFlushing || isOffline {
            let hasFailed = outbox.failedCount > 0
            let foreground = hasFailed
                ? Color(red: 1.0, green: 0.71, blue: 0.67)
                : Color(red: 1.0, green: 0.73, blue: 0.37)
            let background = hasFailed
                ? Color(red: 0.58, green: 0.0, blue: 0.04).opacity(0.45)
                : Color(red: 1.0, green: 0.73, blue: 0.37).opacity(0.15)
            let stroke = hasFailed
                ? Color(red: 1.0, green: 0.71, blue: 0.67).opacity(0.55)
                : Color(red: 1.0, green: 0.73, blue: 0.37).opacity(0.35)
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
                if isOffline && outbox.pendingCount > 0 {
                    return "Offline · \(outbox.pendingCount)"
                }
                if isOffline {
                    return "Offline"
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
                        let iconName = hasFailed
                            ? "exclamationmark.circle.fill"
                            : (isOffline ? "icloud.slash" : "arrow.triangle.2.circlepath")
                        Image(systemName: iconName)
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

private struct OfflineModeBannerView: View {
    let cachedAt: Date?

    private var formattedText: String {
        guard let cachedAt else { return "Offline-Modus" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "de_AT")
        if Calendar.current.isDateInToday(cachedAt) {
            formatter.dateFormat = "HH:mm"
        } else {
            formatter.dateFormat = "dd.MM., HH:mm"
        }
        return "Offline-Modus · Daten vom Stand \(formatter.string(from: cachedAt))"
    }

    var body: some View {
        let amber = Color(red: 1.0, green: 0.73, blue: 0.37)
        HStack(spacing: 8) {
            Spacer(minLength: 0)
            Image(systemName: "wifi.slash")
                .font(.caption.weight(.semibold))
                .foregroundStyle(amber)
            Text(formattedText)
                .font(.caption.weight(.medium))
                .foregroundStyle(amber)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(amber.opacity(0.15))
        .overlay(alignment: .top) {
            Rectangle().fill(amber.opacity(0.30)).frame(height: 0.5)
        }
        .overlay(alignment: .bottom) {
            Rectangle().fill(amber.opacity(0.30)).frame(height: 0.5)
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
