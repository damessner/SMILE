import SwiftUI

enum AccountSettingsRoute: Hashable {
    case webUntis
    case notifications
    case recoveryEmail
    case changePassword
    case releaseHistory
}

enum AccountSettingsValidation {
    static func isValidEmail(_ raw: String) -> Bool {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 254 else { return false }
        let pattern = #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#
        return trimmed.range(of: pattern, options: .regularExpression) != nil
    }

    static func validateNotificationSave(
        email: String,
        classes: [NotificationClassSubscription]
    ) -> String? {
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasActive = classes.contains(where: \.hasAnyFlag)
        if !trimmed.isEmpty && !isValidEmail(trimmed) {
            return "Bitte eine gültige E-Mail-Adresse eingeben."
        }
        if hasActive && trimmed.isEmpty {
            return "Bitte eine gültige E-Mail-Adresse für die Benachrichtigungen angeben."
        }
        return nil
    }

    static func validateRecoveryEmail(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        return isValidEmail(trimmed) ? nil : "Bitte eine gültige E-Mail-Adresse eingeben."
    }

    static func validatePasswordChange(
        currentPassword: String,
        newPassword: String,
        confirmPassword: String
    ) -> String? {
        if currentPassword.isEmpty {
            return "Bitte geben Sie Ihr aktuelles Passwort an."
        }
        if newPassword.count < 12 {
            return "Das neue Passwort muss mindestens 12 Zeichen lang sein."
        }
        if newPassword != confirmPassword {
            return "Die neuen Passwörter stimmen nicht überein."
        }
        if newPassword == currentPassword {
            return "Das neue Passwort muss sich vom bisherigen unterscheiden."
        }
        return nil
    }

    static func canAccessStaffSettings(_ user: User) -> Bool {
        user.role != "pupil"
    }

    static func canMutateAccountSettings(_ user: User, isDemoMode: Bool) -> Bool {
        !isDemoMode && user.viewAs != true
    }

    static func canMutateStaffSettings(_ user: User, isDemoMode: Bool) -> Bool {
        canAccessStaffSettings(user) && canMutateAccountSettings(user, isDemoMode: isDemoMode)
    }
}

// MARK: - WebUntis & Sync Sub-View

struct WebUntisSettingsView: View {
    @EnvironmentObject var api: APIClient
    let user: User
    var onConnectionChanged: () -> Void = {}

    @State private var isLoading = false
    @State private var status: WebUntisStatusResponse?
    @State private var account: WebUntisAccountResponse?
    @State private var outbox: WebUntisOutboxResponse = .empty
    @State private var autoSyncCards: Bool = false
    @State private var isSavingAutoSync = false

    @State private var serverInput = ""
    @State private var schoolInput = ""
    @State private var usernameInput = ""
    @State private var secretInput = ""
    @State private var isConnecting = false
    @State private var isDisconnecting = false
    @State private var showDisconnectConfirmation = false

    @State private var isMutatingOutbox = false
    @State private var mutatingOutboxItemId: String?
    @State private var showClearFailedConfirmation = false

    @State private var errorMessage: String?
    @State private var successMessage: String?

    private var activeUser: User { api.currentUser ?? user }
    private var canMutate: Bool {
        AccountSettingsValidation.canMutateStaffSettings(activeUser, isDemoMode: api.isDemoMode)
    }

    var body: some View {
        List {
            if api.isDemoMode {
                Section {
                    Label(
                        "Demo-Modus: WebUntis-Verbindung und Sync-Postausgang sind deaktiviert.",
                        systemImage: "info.circle"
                    )
                    .font(.footnote)
                    .foregroundStyle(.orange)
                }
            } else if activeUser.viewAs == true {
                Section {
                    Label(
                        "Ansicht als \(activeUser.actUsername ?? activeUser.username) — Änderungen und Postausgang sind schreibgeschützt.",
                        systemImage: "eye.fill"
                    )
                    .font(.footnote)
                    .foregroundStyle(.orange)
                }
            }

            if let errorMessage {
                Section {
                    Text(errorMessage)
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
            }

            if let successMessage {
                Section {
                    Text(successMessage)
                        .font(.footnote)
                        .foregroundStyle(.green)
                }
            }

            Section("Verbindungsstatus") {
                if let linked = account?.account, account?.connected == true {
                    LabeledContent("Status") {
                        Text("Persönlich verbunden")
                            .foregroundStyle(.green)
                            .fontWeight(.semibold)
                    }
                    if let short = linked.teacherShort, !short.isEmpty {
                        LabeledContent("Lehrkraft-Kürzel", value: short)
                    }
                    LabeledContent("Benutzername", value: linked.username)
                    if let school = linked.school, !school.isEmpty {
                        LabeledContent("Schule", value: school)
                    }
                    if let server = linked.server, !server.isEmpty {
                        LabeledContent("Server", value: server)
                    }
                    if canMutate {
                        Button(role: .destructive) {
                            showDisconnectConfirmation = true
                        } label: {
                            HStack {
                                if isDisconnecting {
                                    ProgressView()
                                        .controlSize(.small)
                                }
                                Text("Verbindung trennen")
                            }
                        }
                        .disabled(isDisconnecting)
                    }
                } else {
                    let isServiceConnected = status?.connected == true
                    LabeledContent("Status") {
                        Text(isServiceConnected ? "Verbunden (Dienstkonto)" : "Nicht verbunden")
                            .foregroundStyle(isServiceConnected ? Color.green : Color.orange)
                            .fontWeight(.semibold)
                    }
                    if let school = status?.school, !school.isEmpty {
                        LabeledContent("Schule", value: school)
                    }
                    if let server = status?.server, !server.isEmpty {
                        LabeledContent("Server", value: server)
                    }
                    if let statusError = status?.error, !statusError.isEmpty {
                        Text(statusError)
                            .font(.caption)
                            .foregroundStyle(.red)
                    }
                }
            }

            if canMutate {
                Section(account?.connected == true ? "Zugangsdaten aktualisieren" : "WebUntis verbinden") {
                    TextField("Server (optional, z. B. kratos.webuntis.com)", text: $serverInput)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("Schule (optional)", text: $schoolInput)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("WebUntis-Benutzername", text: $usernameInput)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("WebUntis-Passwort", text: $secretInput)

                    Button {
                        Task { await connectAccount() }
                    } label: {
                        HStack {
                            Spacer()
                            if isConnecting {
                                ProgressView()
                                    .controlSize(.small)
                            }
                            Text(account?.connected == true ? "Verbindung aktualisieren" : "Mit WebUntis verbinden")
                                .fontWeight(.semibold)
                            Spacer()
                        }
                    }
                    .disabled(
                        isConnecting
                        || usernameInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        || secretInput.isEmpty
                    )
                }
            }

            Section {
                Toggle(
                    "Karten automatisch senden",
                    isOn: Binding(
                        get: { autoSyncCards },
                        set: { newValue in
                            Task { await updateAutoSync(newValue) }
                        }
                    )
                )
                .disabled(!canMutate || isSavingAutoSync)
            } header: {
                Text("Automatische Synchronisation")
            } footer: {
                Text("Verhaltenskarten automatisch als Klassenbucheintrag an WebUntis spiegeln.")
            }

            if activeUser.viewAs != true {
                Section {
                    if outbox.items.isEmpty {
                        Text("Keine offenen oder fehlgeschlagenen Einträge.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    } else {
                        HStack {
                            Text("\(outbox.failedCount) fehlgeschlagen · \(outbox.pendingCount) ausstehend")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(outbox.failedCount > 0 ? Color.orange : Color.secondary)
                            Spacer()
                        }

                        if canMutate && outbox.failedCount > 0 {
                            Button {
                                Task { await retryAllOutbox() }
                            } label: {
                                Label("Alle erneut senden", systemImage: "arrow.clockwise")
                            }
                            .disabled(isMutatingOutbox || !outbox.canRetryAny)

                            Button(role: .destructive) {
                                showClearFailedConfirmation = true
                            } label: {
                                Label("Fehlgeschlagene verwerfen", systemImage: "trash")
                            }
                            .disabled(isMutatingOutbox)
                        }

                        ForEach(outbox.items) { item in
                            outboxItemRow(item)
                        }
                    }
                } header: {
                    Text("Sync-Postausgang")
                }
            }
        }
        .navigationTitle("WebUntis & Sync")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !api.isDemoMode {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await loadData() }
                    } label: {
                        if isLoading {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Image(systemName: "arrow.clockwise")
                        }
                    }
                    .disabled(isLoading)
                }
            }
        }
        .task {
            autoSyncCards = activeUser.webuntisAutoSyncCards ?? false
            await loadData()
        }
        .confirmationDialog(
            "WebUntis-Verbindung trennen?",
            isPresented: $showDisconnectConfirmation,
            titleVisibility: .visible
        ) {
            Button("Verbindung trennen", role: .destructive) {
                Task { await disconnectAccount() }
            }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Ihr persönliches WebUntis-Konto wird von SMILE getrennt.")
        }
        .confirmationDialog(
            "Fehlgeschlagene Einträge verwerfen?",
            isPresented: $showClearFailedConfirmation,
            titleVisibility: .visible
        ) {
            Button("Alle fehlgeschlagenen verwerfen", role: .destructive) {
                Task { await clearFailedOutbox() }
            }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Alle fehlgeschlagenen Einträge werden dauerhaft aus dem Postausgang entfernt.")
        }
    }

    @ViewBuilder
    private func outboxItemRow(_ item: WebUntisOutboxItem) -> some View {
        let isItemBusy = isMutatingOutbox || mutatingOutboxItemId == item.id
        let titleParts = [item.pupilName, item.className].compactMap { $0?.isEmpty == false ? $0 : nil }
        let metaParts = [item.date, item.time, item.eventKind, "Versuche \(item.attempts)/\(item.maxAttempts)"]
            .compactMap { $0?.isEmpty == false ? $0 : nil }

        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(titleParts.isEmpty ? (item.kind ?? "Klassenbucheintrag") : titleParts.joined(separator: " · "))
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Text(outboxStatusLabel(item.status))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(item.status == "failed" ? Color.red : Color.orange)
            }

            Text(metaParts.joined(separator: " · "))
                .font(.caption)
                .foregroundStyle(.secondary)

            if let text = item.text, !text.isEmpty {
                Text(text)
                    .font(.caption)
                    .lineLimit(2)
            }

            if let lastError = item.lastError, !lastError.isEmpty {
                Text(lastError)
                    .font(.caption)
                    .foregroundStyle(.red)
            }

            if canMutate && (item.status == "failed" || item.status == "pending") {
                HStack(spacing: 16) {
                    if item.canRetry {
                        Button {
                            Task { await retryOutboxItem(item.id) }
                        } label: {
                            Label("Erneut senden", systemImage: "arrow.clockwise")
                                .font(.caption.weight(.semibold))
                        }
                        .buttonStyle(.borderless)
                        .disabled(isItemBusy)
                    }
                    Button(role: .destructive) {
                        Task { await discardOutboxItem(item.id) }
                    } label: {
                        Label("Verwerfen", systemImage: "trash")
                            .font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.borderless)
                    .disabled(isItemBusy)
                }
                .padding(.top, 2)
            }
        }
        .padding(.vertical, 4)
    }

    private func outboxStatusLabel(_ status: String) -> String {
        switch status {
        case "failed": return "Fehlgeschlagen"
        case "processing": return "Wird gesendet"
        default: return "Ausstehend"
        }
    }

    private func loadData() async {
        guard !api.isDemoMode else { return }
        isLoading = true
        defer { isLoading = false }
        errorMessage = nil

        do {
            async let statusTask = api.getWebUntisStatus()
            async let accountTask = api.getWebUntisAccount()
            let (loadedStatus, loadedAccount) = try await (statusTask, accountTask)
            status = loadedStatus
            account = loadedAccount

            if serverInput.isEmpty {
                serverInput = loadedAccount.account?.server ?? loadedStatus.server ?? ""
            }
            if schoolInput.isEmpty {
                schoolInput = loadedAccount.account?.school ?? loadedStatus.school ?? ""
            }
            if usernameInput.isEmpty {
                usernameInput = loadedAccount.account?.username ?? ""
            }

            if activeUser.viewAs != true {
                if let loadedOutbox = try? await api.getWebUntisOutbox() {
                    outbox = loadedOutbox
                }
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func connectAccount() async {
        guard canMutate else { return }
        isConnecting = true
        errorMessage = nil
        successMessage = nil
        defer { isConnecting = false }

        do {
            let res = try await api.connectWebUntisAccount(
                server: serverInput,
                school: schoolInput,
                username: usernameInput,
                secret: secretInput
            )
            secretInput = ""
            let label = res.teacherShort ?? usernameInput.trimmingCharacters(in: .whitespacesAndNewlines)
            successMessage = "WebUntis-Konto (\(label)) erfolgreich verbunden."
            Haptics.notify(.success)
            onConnectionChanged()
            await loadData()
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func disconnectAccount() async {
        guard canMutate else { return }
        isDisconnecting = true
        errorMessage = nil
        successMessage = nil
        defer { isDisconnecting = false }

        do {
            _ = try await api.disconnectWebUntisAccount()
            successMessage = "WebUntis-Verbindung getrennt."
            Haptics.notify(.success)
            onConnectionChanged()
            await loadData()
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func updateAutoSync(_ enabled: Bool) async {
        guard canMutate else { return }
        let previous = autoSyncCards
        autoSyncCards = enabled
        isSavingAutoSync = true
        errorMessage = nil
        defer { isSavingAutoSync = false }

        do {
            let res = try await api.setWebUntisAutoSyncCards(enabled: enabled)
            autoSyncCards = res.webuntisAutoSyncCards
            Haptics.notify(.success)
        } catch {
            autoSyncCards = previous
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func retryAllOutbox() async {
        guard canMutate else { return }
        isMutatingOutbox = true
        errorMessage = nil
        successMessage = nil
        defer { isMutatingOutbox = false }

        do {
            let res = try await api.retryAllWebUntisOutbox()
            outbox = try await api.getWebUntisOutbox()
            successMessage = res.requeued > 0
                ? "\(res.requeued) Einträge erneut in die Warteschlange gestellt."
                : "Keine fehlgeschlagenen Einträge zum erneuten Senden vorhanden."
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func retryOutboxItem(_ id: String) async {
        guard canMutate else { return }
        mutatingOutboxItemId = id
        errorMessage = nil
        successMessage = nil
        defer { mutatingOutboxItemId = nil }

        do {
            _ = try await api.retryWebUntisOutboxItem(id: id)
            outbox = try await api.getWebUntisOutbox()
            successMessage = "Eintrag wurde erneut verarbeitet."
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func clearFailedOutbox() async {
        guard canMutate else { return }
        isMutatingOutbox = true
        errorMessage = nil
        successMessage = nil
        defer { isMutatingOutbox = false }

        do {
            let res = try await api.clearFailedWebUntisOutbox()
            outbox = try await api.getWebUntisOutbox()
            successMessage = "\(res.deleted) fehlgeschlagene Einträge verworfen."
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func discardOutboxItem(_ id: String) async {
        guard canMutate else { return }
        mutatingOutboxItemId = id
        errorMessage = nil
        successMessage = nil
        defer { mutatingOutboxItemId = nil }

        do {
            _ = try await api.discardWebUntisOutboxItem(id: id)
            outbox = try await api.getWebUntisOutbox()
            successMessage = "Eintrag verworfen."
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - E-Mail-Benachrichtigungen Sub-View

struct NotificationSettingsView: View {
    @EnvironmentObject var api: APIClient
    let user: User

    @State private var email = ""
    @State private var classes: [NotificationClassSubscription] = []
    @State private var isLoading = false
    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var successMessage: String?

    private var activeUser: User { api.currentUser ?? user }
    private var canMutate: Bool {
        AccountSettingsValidation.canMutateStaffSettings(activeUser, isDemoMode: api.isDemoMode)
    }

    var body: some View {
        List {
            if api.isDemoMode {
                Section {
                    Label(
                        "Demo-Modus: E-Mail-Benachrichtigungen können nicht geändert werden.",
                        systemImage: "info.circle"
                    )
                    .font(.footnote)
                    .foregroundStyle(.orange)
                }
            } else if activeUser.viewAs == true {
                Section {
                    Label(
                        "Ansicht als \(activeUser.actUsername ?? activeUser.username) — Benachrichtigungen sind schreibgeschützt.",
                        systemImage: "eye.fill"
                    )
                    .font(.footnote)
                    .foregroundStyle(.orange)
                }
            }

            if let errorMessage {
                Section {
                    Text(errorMessage)
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
            }

            if let successMessage {
                Section {
                    Text(successMessage)
                        .font(.footnote)
                        .foregroundStyle(.green)
                }
            }

            Section {
                TextField("E-Mail-Adresse (z. B. name@ms-telfs.at)", text: $email)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(!canMutate)

                if canMutate,
                   let recovery = activeUser.email?.trimmingCharacters(in: .whitespacesAndNewlines),
                   !recovery.isEmpty,
                   recovery.lowercased() != email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
                    Button("Wiederherstellungs-E-Mail übernehmen (\(recovery))") {
                        email = recovery
                        errorMessage = nil
                    }
                    .font(.footnote)
                }
            } header: {
                Text("Ziel-E-Mail-Adresse")
            } footer: {
                Text("Eigene Meldungen pro Klasse zusammenstellen. Die Adresse wird ohne Bestätigung gespeichert. E-Mails enthalten Schüler*innennamen und Notizen.")
            }

            if isLoading && classes.isEmpty {
                Section("Klassen & Ereignisse") {
                    HStack {
                        Spacer()
                        ProgressView()
                        Spacer()
                    }
                }
            } else if classes.isEmpty {
                Section("Klassen & Ereignisse") {
                    Text(api.isDemoMode ? "Im Demo-Modus sind keine Klassen-Abos verfügbar." : "Keine Klassen gefunden.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            } else {
                ForEach($classes) { $sub in
                    Section("Klasse \(sub.className)") {
                        Toggle("Grün", isOn: $sub.green).disabled(!canMutate)
                        Toggle("Gelb", isOn: $sub.yellow).disabled(!canMutate)
                        Toggle("Rot", isOn: $sub.red).disabled(!canMutate)
                        Toggle("Auszeit", isOn: $sub.timeout).disabled(!canMutate)
                        Toggle("Cooldown", isOn: $sub.cooldown).disabled(!canMutate)
                        Toggle("Wochenbericht", isOn: $sub.weeklyDigest).disabled(!canMutate)
                    }
                }
            }

            if canMutate {
                Section {
                    Button {
                        Task { await savePreferences() }
                    } label: {
                        HStack {
                            Spacer()
                            if isSaving {
                                ProgressView()
                                    .controlSize(.small)
                            }
                            Text("Benachrichtigungen speichern")
                                .fontWeight(.semibold)
                            Spacer()
                        }
                    }
                    .disabled(isSaving || isLoading)
                }
            }
        }
        .navigationTitle("E-Mail-Benachrichtigungen")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await loadPreferences()
        }
    }

    private func loadPreferences() async {
        guard !api.isDemoMode else { return }
        isLoading = true
        defer { isLoading = false }
        errorMessage = nil

        do {
            let res = try await api.getNotificationPreferences()
            email = res.email
            classes = res.classes
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func savePreferences() async {
        guard canMutate else { return }
        if let validationError = AccountSettingsValidation.validateNotificationSave(email: email, classes: classes) {
            errorMessage = validationError
            successMessage = nil
            Haptics.notify(.error)
            return
        }

        isSaving = true
        errorMessage = nil
        successMessage = nil
        defer { isSaving = false }

        do {
            let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
            _ = try await api.saveNotificationPreferences(email: trimmed, subscriptions: classes)
            email = trimmed
            let activeCount = classes.filter(\.hasAnyFlag).count
            successMessage = activeCount > 0
                ? "Benachrichtigungen für \(activeCount) Klasse(n) gespeichert."
                : "Benachrichtigungen entfernt."
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - Wiederherstellungs-E-Mail Sub-View

struct RecoveryEmailView: View {
    @EnvironmentObject var api: APIClient
    let user: User

    @State private var emailInput = ""
    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var successMessage: String?

    private var activeUser: User { api.currentUser ?? user }
    private var canMutate: Bool {
        AccountSettingsValidation.canMutateStaffSettings(activeUser, isDemoMode: api.isDemoMode)
    }

    var body: some View {
        List {
            if api.isDemoMode {
                Section {
                    Label(
                        "Demo-Modus: Wiederherstellungs-E-Mail kann nicht geändert werden.",
                        systemImage: "info.circle"
                    )
                    .font(.footnote)
                    .foregroundStyle(.orange)
                }
            } else if activeUser.viewAs == true {
                Section {
                    Label(
                        "Ansicht als \(activeUser.actUsername ?? activeUser.username) — schreibgeschützt.",
                        systemImage: "eye.fill"
                    )
                    .font(.footnote)
                    .foregroundStyle(.orange)
                }
            }

            if let errorMessage {
                Section {
                    Text(errorMessage)
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
            }

            if let successMessage {
                Section {
                    Text(successMessage)
                        .font(.footnote)
                        .foregroundStyle(.green)
                }
            }

            Section {
                TextField("name@ms-telfs.at", text: $emailInput)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(!canMutate)
            } header: {
                Text("Passwort-Wiederherstellung")
            } footer: {
                if activeUser.role == "admin" {
                    Text("Administrator-Konten können kein Self-Service-Passwort-Reset nutzen. Sie können die Adresse dennoch als Kontakt hinterlegen.")
                } else {
                    Text("Diese E-Mail-Adresse wird verwendet, wenn Sie Ihr Passwort zurücksetzen müssen.")
                }
            }

            if canMutate {
                Section {
                    Button {
                        Task { await saveEmail(clearing: false) }
                    } label: {
                        HStack {
                            Spacer()
                            if isSaving {
                                ProgressView()
                                    .controlSize(.small)
                            }
                            Text("Speichern")
                                .fontWeight(.semibold)
                            Spacer()
                        }
                    }
                    .disabled(isSaving)

                    if let existing = activeUser.email, !existing.isEmpty {
                        Button(role: .destructive) {
                            Task { await saveEmail(clearing: true) }
                        } label: {
                            HStack {
                                Spacer()
                                Text("Wiederherstellungs-E-Mail entfernen")
                                Spacer()
                            }
                        }
                        .disabled(isSaving)
                    }
                }
            }
        }
        .navigationTitle("Wiederherstellungs-E-Mail")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            emailInput = activeUser.email ?? ""
        }
    }

    private func saveEmail(clearing: Bool) async {
        guard canMutate else { return }
        let candidate = clearing ? "" : emailInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if let validationError = AccountSettingsValidation.validateRecoveryEmail(candidate) {
            errorMessage = validationError
            successMessage = nil
            Haptics.notify(.error)
            return
        }

        isSaving = true
        errorMessage = nil
        successMessage = nil
        defer { isSaving = false }

        do {
            let res = try await api.updateRecoveryEmail(candidate.isEmpty ? nil : candidate)
            let persisted = res.user?.email ?? (candidate.isEmpty ? nil : candidate)
            emailInput = persisted ?? ""
            successMessage = persisted != nil
                ? "Wiederherstellungs-E-Mail gespeichert."
                : "Wiederherstellungs-E-Mail entfernt."
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - Passwort ändern Sub-View

struct ChangePasswordView: View {
    @EnvironmentObject var api: APIClient
    let user: User
    var onBiometricsUpdated: () -> Void = {}

    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var successMessage: String?

    private var activeUser: User { api.currentUser ?? user }
    private var canMutate: Bool {
        AccountSettingsValidation.canMutateAccountSettings(activeUser, isDemoMode: api.isDemoMode)
    }

    var body: some View {
        List {
            if api.isDemoMode {
                Section {
                    Label(
                        "Demo-Modus: Passwortänderungen sind deaktiviert.",
                        systemImage: "info.circle"
                    )
                    .font(.footnote)
                    .foregroundStyle(.orange)
                }
            } else if activeUser.viewAs == true {
                Section {
                    Label(
                        "Ansicht als \(activeUser.actUsername ?? activeUser.username) — Passwortänderung ist schreibgeschützt.",
                        systemImage: "eye.fill"
                    )
                    .font(.footnote)
                    .foregroundStyle(.orange)
                }
            }

            if let errorMessage {
                Section {
                    Text(errorMessage)
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
            }

            if let successMessage {
                Section {
                    Text(successMessage)
                        .font(.footnote)
                        .foregroundStyle(.green)
                }
            }

            Section {
                SecureField("Aktuelles Passwort", text: $currentPassword)
                    .disabled(!canMutate)
                SecureField("Neues Passwort", text: $newPassword)
                    .disabled(!canMutate)
                SecureField("Neues Passwort bestätigen", text: $confirmPassword)
                    .disabled(!canMutate)
            } header: {
                Text("Neues Passwort festlegen")
            } footer: {
                Text("Mindestens 12 Zeichen, Groß-/Kleinbuchstaben und Ziffer. Gespeicherte Face ID / Touch ID Daten werden automatisch aktualisiert.")
            }

            if canMutate {
                Section {
                    Button {
                        Task { await submitPasswordChange() }
                    } label: {
                        HStack {
                            Spacer()
                            if isSaving {
                                ProgressView()
                                    .controlSize(.small)
                            }
                            Text("Passwort ändern")
                                .fontWeight(.semibold)
                            Spacer()
                        }
                    }
                    .disabled(
                        isSaving
                        || currentPassword.isEmpty
                        || newPassword.isEmpty
                        || confirmPassword.isEmpty
                    )
                }
            }
        }
        .navigationTitle("Passwort ändern")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func submitPasswordChange() async {
        guard canMutate else { return }
        if let validationError = AccountSettingsValidation.validatePasswordChange(
            currentPassword: currentPassword,
            newPassword: newPassword,
            confirmPassword: confirmPassword
        ) {
            errorMessage = validationError
            successMessage = nil
            Haptics.notify(.error)
            return
        }

        isSaving = true
        errorMessage = nil
        successMessage = nil
        defer { isSaving = false }

        do {
            let nextPassword = newPassword
            _ = try await api.changePassword(currentPassword: currentPassword, newPassword: nextPassword)
            if KeychainBiometricsService.hasSavedCredentials {
                KeychainBiometricsService.save(
                    username: activeUser.username,
                    password: nextPassword,
                    serverURL: api.baseURL
                )
                onBiometricsUpdated()
            }
            currentPassword = ""
            newPassword = ""
            confirmPassword = ""
            successMessage = "Passwort wurde erfolgreich geändert."
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}
