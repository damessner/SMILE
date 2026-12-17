import SwiftUI

struct MainTabView: View {
    @EnvironmentObject var api: APIClient
    @EnvironmentObject var outbox: OfflineOutboxStore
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

                if shouldShowOutboxBanner {
                    offlineSyncBanner
                }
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
            OfflineOutboxSheet()
                .environmentObject(outbox)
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
        .onChange(of: outbox.syncRevision) { _, newRevision in
            if newRevision > 0 {
                Task { await refreshActiveBadge() }
            }
        }
    }

    private var shouldShowOutboxBanner: Bool {
        !api.isDemoMode && user.viewAs != true && (!outbox.isOnline || outbox.pendingCount > 0 || outbox.failedCount > 0)
    }

    private var outboxBannerText: String {
        let pending = outbox.pendingCount
        let failed = outbox.failedCount
        let pendingWord = pending == 1 ? "ausstehende Aktion" : "ausstehende Aktionen"
        let failedWord = failed == 1 ? "fehlgeschlagene Aktion" : "fehlgeschlagene Aktionen"

        if !outbox.isOnline {
            if pending > 0 {
                return "Offline · \(pending) \(pendingWord)"
            }
            if failed > 0 {
                return "Offline · \(failed) \(failedWord)"
            }
            return "Offline · Änderungen werden lokal gespeichert"
        }
        if outbox.isFlushing {
            return "Wird gesendet… (\(pending))"
        }
        if pending > 0 {
            return "\(pending) \(pendingWord)"
        }
        return "\(failed) \(failedWord)"
    }

    private var offlineSyncBanner: some View {
        let amber = Color(red: 0.97, green: 0.75, blue: 0.11)
        let isErrorOnly = outbox.isOnline && outbox.pendingCount == 0 && outbox.failedCount > 0
        let accent = isErrorOnly ? Color.red : amber

        return HStack(spacing: 10) {
            Button {
                showOutboxSheet = true
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: !outbox.isOnline ? "icloud.slash" : (isErrorOnly ? "exclamationmark.triangle.fill" : "arrow.triangle.2.circlepath"))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(accent)
                    Text(outboxBannerText)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(accent)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if outbox.pendingCount > 0 {
                Button {
                    Task { await api.flushOutbox() }
                } label: {
                    if outbox.isFlushing {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(.black)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                    } else {
                        Text("Jetzt senden")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color(red: 0.25, green: 0.18, blue: 0.0))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                    }
                }
                .background(amber, in: Capsule())
                .disabled(outbox.isFlushing)
            } else {
                Button("Details") {
                    showOutboxSheet = true
                }
                .font(.caption2.weight(.bold))
                .foregroundStyle(accent)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(accent.opacity(0.15), in: RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(accent.opacity(0.40), lineWidth: 1)
        )
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background(Color(red: 0.05, green: 0.07, blue: 0.12))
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

struct OfflineOutboxSheet: View {
    @EnvironmentObject var outbox: OfflineOutboxStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section("Verbindungsstatus") {
                    HStack {
                        Image(systemName: outbox.isOnline ? "wifi" : "icloud.slash")
                            .foregroundStyle(outbox.isOnline ? .green : .yellow)
                        Text(outbox.isOnline ? "Online" : "Offline")
                            .fontWeight(.semibold)
                        Spacer()
                        if outbox.pendingCount > 0 {
                            Button {
                                Task { await outbox.flush() }
                            } label: {
                                if outbox.isFlushing {
                                    ProgressView().controlSize(.small)
                                } else {
                                    Text("Jetzt senden")
                                        .font(.caption.weight(.bold))
                                }
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(.yellow)
                            .foregroundStyle(.black)
                            .controlSize(.small)
                            .disabled(outbox.isFlushing || !outbox.isOnline)
                        }
                    }
                }

                Section("Ausstehende Aktionen (\(outbox.pendingCount))") {
                    if outbox.entries.isEmpty {
                        Text("Keine ausstehenden Aktionen.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(outbox.entries) { entry in
                            HStack(alignment: .top, spacing: 10) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(entry.displayLabel)
                                        .font(.subheadline.weight(.semibold))
                                    if let note = entry.note, !note.isEmpty {
                                        Text(note)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Text("Wird bei Verbindung gesendet · \(formatDate(entry.createdAt))")
                                        .font(.caption2)
                                        .foregroundStyle(.yellow)
                                }
                                Spacer()
                                Button("Verwerfen", role: .destructive) {
                                    outbox.removePending(id: entry.id)
                                }
                                .font(.caption.weight(.semibold))
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }

                if !outbox.failedEntries.isEmpty {
                    Section {
                        ForEach(outbox.failedEntries) { failed in
                            HStack(alignment: .top, spacing: 10) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(failed.label)
                                        .font(.subheadline.weight(.semibold))
                                    Text(failed.errorMessage)
                                        .font(.caption)
                                        .foregroundStyle(.red)
                                    Text(formatDate(failed.failedAt))
                                        .font(.caption2)
                                        .foregroundStyle(.tertiary)
                                }
                                Spacer()
                                Button("Verwerfen", role: .destructive) {
                                    outbox.discardFailed(id: failed.id)
                                }
                                .font(.caption.weight(.semibold))
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                            }
                            .padding(.vertical, 2)
                        }
                        if outbox.failedEntries.count > 1 {
                            Button("Alle fehlgeschlagenen verwerfen", role: .destructive) {
                                outbox.clearFailed()
                            }
                        }
                    } header: {
                        Text("Fehlgeschlagene Aktionen (\(outbox.failedCount))")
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

    private func formatDate(_ date: Date) -> String {
        let out = DateFormatter()
        out.locale = Locale(identifier: "de_AT")
        out.dateStyle = .short
        out.timeStyle = .short
        return out.string(from: date)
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
