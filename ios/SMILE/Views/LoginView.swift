import SwiftUI

struct LoginView: View {
    @EnvironmentObject var api: APIClient

    @State private var serverAddress = ""
    @State private var username = ""
    @State private var password = ""
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var loginNotice: String?
    @State private var passwordResetEnabled = false
    @State private var showPasswordResetSheet = false

    /// The entered server address, normalized (https assumed for bare domains).
    /// Empty input means: use the stored/default server.
    private var normalizedServer: String? {
        let trimmed = serverAddress.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : APIClient.normalizeServerURL(trimmed)
    }

    /// Target server for checking password reset availability.
    /// Returns `nil` when the user entered an invalid/disallowed server URL or when
    /// a migrated insecure server URL is waiting to be replaced.
    private var effectiveServerURL: String? {
        let trimmed = serverAddress.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return api.migratedInsecureServerURL != nil ? nil : api.baseURL
        }
        return normalizedServer
    }

    private var canSubmit: Bool {
        !username.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Color(red: 0.03, green: 0.04, blue: 0.07)
                    .ignoresSafeArea()

                ScrollView {
                    VStack(spacing: 28) {
                        // Brand Header
                        VStack(spacing: 12) {
                            Image("SmileLogo")
                                .resizable()
                                .aspectRatio(contentMode: .fit)
                                .frame(height: 52)

                            Text("Mittelschule Telfs · Schulalltag & Statistik")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        .padding(.top, 36)

                        // Login Card
                        VStack(spacing: 18) {
                            if let notice = loginNotice {
                                HStack(spacing: 10) {
                                    Image(systemName: "checkmark.circle.fill")
                                        .foregroundStyle(.green)
                                    Text(notice)
                                        .font(.footnote.weight(.medium))
                                        .foregroundStyle(.green)
                                    Spacer()
                                }
                                .padding(12)
                                .background(Color.green.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
                            }

                            if let error = errorMessage {
                                HStack(spacing: 10) {
                                    Image(systemName: "exclamationmark.triangle.fill")
                                        .foregroundStyle(.red)
                                    Text(error)
                                        .font(.footnote.weight(.medium))
                                        .foregroundStyle(.red)
                                    Spacer()
                                }
                                .padding(12)
                                .background(Color.red.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
                            }

                            // Server / Domain — optional; left empty the stored/default
                            // server is used. A typed address is normalized and stored on
                            // the device together with the login.
                            VStack(alignment: .leading, spacing: 6) {
                                Text("Server / Domain")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)

                                TextField("Server / Domain (z. B. smile.schule.intern)", text: $serverAddress)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    .keyboardType(.URL)
                                    .textContentType(.URL)
                                    .padding(14)
                                    .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12)
                                            .stroke(Color.white.opacity(0.12), lineWidth: 1)
                                    )

                                if let normalized = normalizedServer,
                                   normalized.hasPrefix("http://"),
                                   let host = URL(string: normalized)?.host,
                                   !APIClient.isLoopbackHost(host) {
                                    Label("Achtung: unverschlüsselte HTTP-Verbindung — Zugangsdaten werden im Klartext übertragen. Nur im vertrauenswürdigen Netz verwenden.", systemImage: "exclamationmark.triangle.fill")
                                        .font(.caption2)
                                        .foregroundStyle(.orange)
                                }
                            }

                            VStack(alignment: .leading, spacing: 6) {
                                Text("Benutzername / Kürzel")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)

                                TextField("z. B. mes oder Lehrerkürzel", text: $username)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    .textContentType(.username)
                                    .padding(14)
                                    .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12)
                                            .stroke(Color.white.opacity(0.12), lineWidth: 1)
                                    )
                            }

                            VStack(alignment: .leading, spacing: 6) {
                                Text("Passwort")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)

                                SecureField("Passwort eingeben", text: $password)
                                    .textContentType(.password)
                                    .padding(14)
                                    .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12)
                                            .stroke(Color.white.opacity(0.12), lineWidth: 1)
                                    )
                                    .onSubmit {
                                        Task { await performLogin() }
                                    }
                            }

                            Button {
                                Task { await performLogin() }
                            } label: {
                                HStack(spacing: 10) {
                                    if isLoading {
                                        ProgressView()
                                            .tint(.white)
                                    } else {
                                        Image(systemName: "arrow.right.circle.fill")
                                        Text("Anmelden")
                                            .fontWeight(.bold)
                                    }
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 15)
                                .background(Color.blue, in: RoundedRectangle(cornerRadius: 14))
                                .foregroundStyle(.white)
                            }
                            .disabled(isLoading || !canSubmit)

                            if KeychainBiometricsService.hasSavedCredentials {
                                Button {
                                    Task { await performBiometricLogin() }
                                } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: "faceid")
                                            .font(.title3)
                                        Text("Mit \(KeychainBiometricsService.biometricTypeLabel) anmelden")
                                            .fontWeight(.semibold)
                                    }
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 13)
                                    .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                                    .foregroundStyle(.white)
                                }
                                .disabled(isLoading)
                            }

                            Divider()
                                .overlay(Color.white.opacity(0.10))
                                .padding(.top, 4)

                            if passwordResetEnabled {
                                Button {
                                    showPasswordResetSheet = true
                                } label: {
                                    Text("Passwort vergessen?")
                                        .font(.footnote.weight(.semibold))
                                        .foregroundStyle(Color(red: 0.71, green: 0.77, blue: 1.0))
                                        .padding(.vertical, 4)
                                }
                                .disabled(isLoading)
                            } else {
                                Text("Passwort vergessen? Bitte die Schulleitung kontaktieren.")
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                                    .multilineTextAlignment(.center)
                            }
                        }
                        .padding(24)
                        .frame(maxWidth: 440)
                        .background(Color(red: 0.07, green: 0.09, blue: 0.15), in: RoundedRectangle(cornerRadius: 22))
                        .overlay(
                            RoundedRectangle(cornerRadius: 22)
                                .stroke(Color.white.opacity(0.08), lineWidth: 1)
                        )

                    }
                    .padding()
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .task {
            // Prefill only the stored login name. The server field stays empty and
            // falls back to the stored/default server; the password lives in the Keychain.
            if username.isEmpty, let last = api.lastUsername {
                username = last
            }
            if errorMessage == nil, let rejected = api.migratedInsecureServerURL {
                errorMessage = "Die gespeicherte unverschlüsselte Server-Adresse (\(rejected)) ist aus Sicherheitsgründen nicht mehr zulässig. Bitte auf https:// umstellen."
            }
        }
        .task(id: effectiveServerURL) {
            guard let targetURL = effectiveServerURL else {
                passwordResetEnabled = false
                return
            }
            if !serverAddress.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
            }
            let status = await api.getPasswordResetStatus(serverURL: targetURL)
            guard !Task.isCancelled else { return }
            passwordResetEnabled = status.enabled
        }
        .sheet(isPresented: $showPasswordResetSheet) {
            PasswordResetSheet(
                baseURLOverride: effectiveServerURL,
                initialIdentifier: username.trimmingCharacters(in: .whitespacesAndNewlines),
                onResetCompleted: { notice in
                    errorMessage = nil
                    loginNotice = notice
                }
            )
            .environmentObject(api)
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
            .presentationBackground(Color(red: 0.11, green: 0.12, blue: 0.17))
        }
    }

    private func performLogin() async {
        errorMessage = nil

        // Empty server field = stored/default server; a typed address is normalized
        // (bare domains get https://; explicit http:// is restricted to local/private
        // hosts by APIClient.normalizeServerURL) and persisted on the device.
        let serverInput = serverAddress.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized: String
        if serverInput.isEmpty {
            if let rejected = api.migratedInsecureServerURL {
                errorMessage = "Die gespeicherte unverschlüsselte Server-Adresse (\(rejected)) ist aus Sicherheitsgründen nicht mehr zulässig. Bitte eine https://-Adresse eingeben."
                return
            }
            normalized = api.baseURL
        } else if let candidate = APIClient.normalizeServerURL(serverInput) {
            normalized = candidate
        } else {
            errorMessage = "Ungültige Server-Adresse. Bitte eine gültige Domain oder IP-Adresse eingeben (z. B. smile.schule.intern, 172.16.1.11 oder https://smiletelfs.dpdns.org). Ohne „http(s)://“ wird https:// verwendet; unverschlüsseltes http:// ist nur für lokale/private Adressen erlaubt."
            return
        }

        isLoading = true
        defer { isLoading = false }

        let cleanUser = username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        do {
            // Persist the server address on the device; switching the server drops the
            // old session (cookies belong to the old host).
            try api.setBaseURL(normalized)
            _ = try await api.login(username: cleanUser, password: password)
            // Store the login on this device: username + server in UserDefaults,
            // password in the biometry-protected Keychain (scoped to this server).
            api.lastUsername = cleanUser
            if !api.isDemoMode {
                KeychainBiometricsService.save(username: cleanUser, password: password, serverURL: api.baseURL)
            }
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func performBiometricLogin() async {
        errorMessage = nil
        isLoading = true
        defer { isLoading = false }

        do {
            let creds = try await KeychainBiometricsService.unlockWithBiometrics()
            // Replay the stored password only against the server it was saved for.
            if let savedServer = creds.serverURL {
                guard let normalized = APIClient.normalizeServerURL(savedServer) else {
                    errorMessage = "Die gespeicherte Server-Adresse (\(savedServer)) ist nicht mehr zulässig. Bitte mit https:// neu anmelden."
                    Haptics.notify(.error)
                    return
                }
                if normalized != api.baseURL {
                    try api.setBaseURL(normalized)
                    serverAddress = normalized
                }
            }
            username = creds.username
            _ = try await api.login(username: creds.username, password: creds.password)
            api.lastUsername = creds.username
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}

private struct PasswordResetSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let baseURLOverride: String?
    let onResetCompleted: (String) -> Void

    enum ResetMode {
        case forgot
        case reset
    }

    @State private var mode: ResetMode = .forgot
    @State private var identifier: String
    @State private var tokenInput = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var isSubmitting = false
    @State private var errorMessage: String?
    @State private var forgotNotice: String?

    private static let defaultNotice =
        "Falls ein passendes Konto mit hinterlegter E-Mail-Adresse existiert, wurde ein Link zum Zurücksetzen versendet."

    init(
        baseURLOverride: String?,
        initialIdentifier: String,
        onResetCompleted: @escaping (String) -> Void
    ) {
        self.baseURLOverride = baseURLOverride
        self.onResetCompleted = onResetCompleted
        _identifier = State(initialValue: initialIdentifier)
    }

    private var canSubmitForgot: Bool {
        !identifier.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if mode == .forgot {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Passwort zurücksetzen")
                            .font(.title2.weight(.bold))
                            .foregroundStyle(.white)

                        Text("Geben Sie Ihren Benutzernamen oder Ihre hinterlegte E-Mail-Adresse ein. Sie erhalten einen 30 Minuten gültigen Link per E-Mail.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    if let error = errorMessage {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(.red)
                            Text(error)
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(.red)
                            Spacer()
                        }
                        .padding(12)
                        .background(Color.red.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
                    }

                    if let notice = forgotNotice {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(.green)
                            Text(notice)
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(.green)
                            Spacer()
                        }
                        .padding(12)
                        .background(Color.green.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        Text("Benutzername oder E-Mail-Adresse")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.white)

                        TextField("z.B. ofj oder vorname.nachname@schule.at", text: $identifier)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.emailAddress)
                            .textContentType(.username)
                            .padding(14)
                            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .stroke(Color.white.opacity(0.14), lineWidth: 1)
                            )
                            .onSubmit {
                                Task { await submitForgot() }
                            }
                    }

                    Button {
                        Task { await submitForgot() }
                    } label: {
                        HStack(spacing: 8) {
                            if isSubmitting {
                                ProgressView()
                                    .tint(.white)
                            } else {
                                Image(systemName: "envelope")
                                Text("Link zum Zurücksetzen senden")
                                    .fontWeight(.semibold)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Color(red: 0.15, green: 0.39, blue: 0.92), in: RoundedRectangle(cornerRadius: 12))
                        .foregroundStyle(.white)
                    }
                    .disabled(isSubmitting || !canSubmitForgot)

                    Button {
                        mode = .reset
                        errorMessage = nil
                    } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "key.fill")
                            Text("Ich habe bereits einen Reset-Token")
                                .fontWeight(.semibold)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 13)
                        .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12)
                                .stroke(Color.white.opacity(0.14), lineWidth: 1)
                        )
                        .foregroundStyle(.white)
                    }
                    .disabled(isSubmitting)

                    HStack {
                        Spacer()
                        Button {
                            dismiss()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "arrow.left")
                                    .font(.footnote.weight(.semibold))
                                Text("Zurück zur Anmeldung")
                                    .font(.footnote.weight(.semibold))
                            }
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 8)
                            .padding(.horizontal, 12)
                        }
                        .disabled(isSubmitting)
                        Spacer()
                    }

                    Divider()
                        .overlay(Color.white.opacity(0.12))

                    Text("Keine E-Mail-Adresse hinterlegt? Bitte die Schulleitung kontaktieren.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Neues Passwort festlegen")
                            .font(.title2.weight(.bold))
                            .foregroundStyle(.white)

                        Text("Fügen Sie den Reset-Token oder den vollständigen Link aus der E-Mail ein und wählen Sie ein neues Passwort.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    if let error = errorMessage {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(.red)
                            Text(error)
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(.red)
                            Spacer()
                        }
                        .padding(12)
                        .background(Color.red.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
                    }

                    VStack(alignment: .leading, spacing: 12) {
                        TextField("Reset-Token oder Link", text: $tokenInput)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .padding(14)
                            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .stroke(Color.white.opacity(0.14), lineWidth: 1)
                            )

                        SecureField("Neues Passwort (mind. 12 Zeichen)", text: $newPassword)
                            .padding(14)
                            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .stroke(Color.white.opacity(0.14), lineWidth: 1)
                            )

                        SecureField("Neues Passwort wiederholen", text: $confirmPassword)
                            .padding(14)
                            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .stroke(Color.white.opacity(0.14), lineWidth: 1)
                            )
                    }

                    Button {
                        Task { await submitReset() }
                    } label: {
                        HStack(spacing: 8) {
                            if isSubmitting {
                                ProgressView()
                                    .tint(.white)
                            } else {
                                Text("Neues Passwort speichern")
                                    .fontWeight(.semibold)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Color(red: 0.15, green: 0.39, blue: 0.92), in: RoundedRectangle(cornerRadius: 12))
                        .foregroundStyle(.white)
                    }
                    .disabled(isSubmitting)

                    HStack {
                        Spacer()
                        Button("Zurück zur Link-Anforderung") {
                            mode = .forgot
                            errorMessage = nil
                        }
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .disabled(isSubmitting)
                        Spacer()
                    }

                    HStack {
                        Spacer()
                        Button {
                            dismiss()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "arrow.left")
                                    .font(.footnote.weight(.semibold))
                                Text("Zurück zur Anmeldung")
                                    .font(.footnote.weight(.semibold))
                            }
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 4)
                            .padding(.horizontal, 12)
                        }
                        .disabled(isSubmitting)
                        Spacer()
                    }
                }
            }
            .padding(24)
            .padding(.top, 8)
        }
    }

    private func submitForgot() async {
        let trimmed = identifier.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            errorMessage = "Bitte geben Sie Ihren Benutzernamen oder Ihre E-Mail-Adresse ein."
            return
        }
        errorMessage = nil
        forgotNotice = nil
        isSubmitting = true
        defer { isSubmitting = false }

        do {
            let result = try await api.requestPasswordReset(
                identifier: trimmed,
                serverURL: baseURLOverride
            )
            let serverNotice = result.notice?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            forgotNotice = serverNotice.isEmpty ? Self.defaultNotice : serverNotice
            identifier = ""
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func submitReset() async {
        let cleanToken = PasswordResetHelpers.extractResetToken(from: tokenInput)
        guard cleanToken.count >= 16 else {
            errorMessage = "Bitte geben Sie einen gültigen Reset-Token oder den Link aus der E-Mail ein."
            return
        }
        if let validationError = PasswordResetHelpers.validateNewPassword(newPassword, confirmPassword: confirmPassword) {
            errorMessage = validationError
            return
        }
        errorMessage = nil
        isSubmitting = true
        defer { isSubmitting = false }

        do {
            let result = try await api.confirmPasswordReset(
                token: cleanToken,
                newPassword: newPassword,
                baseURLOverride: baseURLOverride
            )
            let notice = result.notice?.trimmingCharacters(in: .whitespacesAndNewlines)
            Haptics.notify(.success)
            onResetCompleted(
                (notice?.isEmpty == false)
                    ? notice!
                    : "Ihr Passwort wurde erfolgreich geändert. Sie können sich jetzt anmelden."
            )
            dismiss()
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}

struct ForcePasswordChangeView: View {
    @EnvironmentObject var api: APIClient
    let user: User

    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var isSaving = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Willkommen, \(user.displayName)! Bitte legen Sie aus Sicherheitsgründen ein persönliches Passwort fest (mindestens 12 Zeichen, Groß-/Kleinbuchstaben und Ziffer).")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }

                if let error = errorMessage {
                    Section {
                        Text(error)
                            .foregroundStyle(.red)
                            .font(.footnote)
                    }
                }

                Section("Passwort ändern") {
                    SecureField("Bisheriges Start-Passwort", text: $currentPassword)
                    SecureField("Neues Passwort (mind. 12 Zeichen)", text: $newPassword)
                    SecureField("Neues Passwort wiederholen", text: $confirmPassword)
                }

                Section {
                    Button {
                        Task { await updatePassword() }
                    } label: {
                        HStack {
                            Spacer()
                            if isSaving {
                                ProgressView()
                            } else {
                                Text("Passwort speichern & weiter")
                                    .fontWeight(.bold)
                            }
                            Spacer()
                        }
                    }
                    .disabled(isSaving || currentPassword.isEmpty || newPassword.count < 12 || newPassword != confirmPassword)
                }
            }
            .navigationTitle("Start-Passwort ändern")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abmelden") {
                        Task { await api.logout() }
                    }
                }
            }
        }
    }

    private func updatePassword() async {
        guard newPassword == confirmPassword else {
            errorMessage = "Die neuen Passwörter stimmen nicht überein."
            return
        }
        errorMessage = nil
        isSaving = true
        defer { isSaving = false }

        do {
            _ = try await api.changePassword(currentPassword: currentPassword, newPassword: newPassword)
            KeychainBiometricsService.save(username: user.username, password: newPassword, serverURL: api.baseURL)
            Haptics.notify(.success)
        } catch {
            Haptics.notify(.error)
            errorMessage = error.localizedDescription
        }
    }
}
