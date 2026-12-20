package at.ac.mstelfs.smile.ui

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ArrowCircleRight
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Mail
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import at.ac.mstelfs.smile.R
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.CredentialsStore
import at.ac.mstelfs.smile.data.ServerAddress
import at.ac.mstelfs.smile.data.extractResetToken
import at.ac.mstelfs.smile.data.validateNewPassword
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileLoginCard
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import javax.crypto.Cipher

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoginScreen(api: ApiClient) {
    val context = LocalContext.current
    val view = LocalView.current
    val activity = LocalContext.current as? androidx.fragment.app.FragmentActivity
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }

    val migratedInsecureServerURL by api.migratedInsecureServerURL.collectAsState()
    var serverAddress by remember { mutableStateOf("") }
    var username by remember { mutableStateOf(api.lastUsername ?: "") }
    var password by remember { mutableStateOf("") }
    var isLoading by remember { mutableStateOf(false) }
    var loginNotice by remember { mutableStateOf<String?>(null) }
    var passwordResetEnabled by remember { mutableStateOf(false) }
    var showPasswordResetSheet by remember { mutableStateOf(false) }
    var errorMessage by remember {
        mutableStateOf(
            api.migratedInsecureServerURL.value?.let { rejected ->
                "Die gespeicherte unverschlüsselte Server-Adresse ($rejected) ist aus Sicherheitsgründen nicht mehr zulässig. Bitte auf https:// umstellen."
            }
        )
    }

    val normalizedServer: String? = serverAddress.trim().takeIf { it.isNotEmpty() }?.let { ServerAddress.normalizeServerURL(it) }
    val effectiveServerUrl: String? = if (serverAddress.trim().isEmpty()) {
        if (migratedInsecureServerURL != null) null else api.baseURL
    } else {
        normalizedServer
    }
    val canSubmit = username.trim().isNotEmpty() && password.isNotEmpty()
    val hasSaved = remember { CredentialsStore.hasSavedCredentials(context) }

    LaunchedEffect(effectiveServerUrl) {
        if (effectiveServerUrl == null) {
            passwordResetEnabled = false
            return@LaunchedEffect
        }
        if (serverAddress.isNotBlank()) {
            delay(350)
        }
        passwordResetEnabled = api.getPasswordResetStatus(serverURL = effectiveServerUrl).enabled
    }

    fun showError(e: Throwable) {
        Haptics.run { view.notify(false) }
        errorMessage = e.localizedMessage ?: "Fehler"
    }

    fun performLogin() {
        errorMessage = null
        val serverInput = serverAddress.trim()
        val normalized: String = if (serverInput.isEmpty()) {
            val rejected = api.migratedInsecureServerURL.value
            if (rejected != null) {
                errorMessage = "Die gespeicherte unverschlüsselte Server-Adresse ($rejected) ist aus Sicherheitsgründen nicht mehr zulässig. Bitte eine https://-Adresse eingeben."
                return
            }
            api.baseURL
        } else {
            ServerAddress.normalizeServerURL(serverInput) ?: run {
                errorMessage = "Ungültige Server-Adresse. Bitte eine gültige Domain oder IP-Adresse eingeben (z. B. smile.schule.intern, 172.16.1.11 oder https://smiletelfs.dpdns.org). Ohne „http(s)://“ wird https:// verwendet; unverschlüsseltes http:// ist nur für lokale/private Adressen erlaubt."
                return
            }
        }
        isLoading = true
        scope.launch {
            try {
                api.setServerAddress(normalized)
                val cleanUser = username.trim().lowercase()
                api.login(cleanUser, password)
                api.lastUsername = cleanUser
                if (!api.isDemoMode.value) {
                    CredentialsStore.save(context, cleanUser, password, api.baseURL)
                }
                Haptics.run { view.notify(true) }
            } catch (e: Exception) {
                showError(e)
            } finally {
                isLoading = false
            }
        }
    }

    fun performBiometricLogin() {
        if (activity == null) return
        errorMessage = null
        val cipher = CredentialsStore.decryptCipher(context)
        if (cipher == null) {
            errorMessage = "Keine gespeicherten Anmeldedaten gefunden. Bitte zuerst mit Passwort anmelden."
            return
        }
        isLoading = true
        val executor = ContextCompat.getMainExecutor(context)
        val prompt = BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val unlocked = result.cryptoObject?.cipher
                    scope.launch {
                        try {
                            if (unlocked == null) throw ApiException.NetworkError("Authentifizierung fehlgeschlagen.")
                            val creds = CredentialsStore.readWithUnlockedCipher(context, unlocked)
                            // Replay the stored password only against the server it was saved for.
                            creds.serverURL?.let { saved ->
                                val norm = ServerAddress.normalizeServerURL(saved)
                                    ?: throw ApiException.NetworkError(
                                        "Die gespeicherte Server-Adresse ($saved) ist nicht mehr zulässig. Bitte mit https:// neu anmelden."
                                    )
                                if (norm != api.baseURL) {
                                    api.setServerAddress(norm)
                                    serverAddress = norm
                                }
                            }
                            username = creds.username
                            api.login(creds.username, creds.password)
                            api.lastUsername = creds.username
                            Haptics.run { view.notify(true) }
                        } catch (e: Exception) {
                            showError(e)
                        } finally {
                            isLoading = false
                        }
                    }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    isLoading = false
                    if (errorCode != BiometricPrompt.ERROR_USER_CANCELED &&
                        errorCode != BiometricPrompt.ERROR_NEGATIVE_BUTTON &&
                        errorCode != BiometricPrompt.ERROR_CANCELED
                    ) {
                        errorMessage = errString.toString()
                    }
                }
            },
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Mit Biometrie anmelden")
            .setSubtitle("Fingerabdruck oder Gesichtserkennung")
            // BIOMETRIC_STRONG only: the Keystore key requires strong biometry
            // (setUserAuthenticationRequired), so offering DEVICE_CREDENTIAL
            // here would let a shared device PIN unlock the stored password.
            .setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_STRONG
            )
            .build()
        prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
    }

    val biometricLabel = remember {
        if (BiometricManager.from(context).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) ==
            BiometricManager.BIOMETRIC_SUCCESS
        ) "Fingerabdruck / Gesicht" else "Biometrie"
    }

    Scaffold(
        containerColor = SmileBackground,
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState()),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(28.dp),
            ) {
                Spacer(modifier = Modifier.height(20.dp))

                // Brand Header
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Image(
                        painter = painterResource(R.drawable.logo),
                        contentDescription = "SMILE Logo",
                        modifier = Modifier.height(52.dp),
                    )
                    Text(
                        "Mittelschule Telfs · Schulalltag & Statistik",
                        color = Color.White.copy(alpha = 0.6f),
                        fontSize = 14.sp,
                    )
                }

                // Login Card
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp)
                        .then(Modifier.fillMaxWidth(0.95f))
                        .background(SmileLoginCard, RoundedCornerShape(22.dp))
                        .padding(24.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                ) {
                    loginNotice?.let { notice ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(Color(0xFF22C55E).copy(alpha = 0.14f), RoundedCornerShape(12.dp))
                                .padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Default.CheckCircle, contentDescription = null, tint = Color(0xFF4ADE80))
                            Text(notice, color = Color(0xFF86EFAC), fontSize = 12.sp, fontWeight = FontWeight.Medium)
                        }
                    }

                    errorMessage?.let { error ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(Color(0xFFF87171).copy(alpha = 0.14f), RoundedCornerShape(12.dp))
                                .padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171))
                            Text(error, color = Color(0xFFF87171), fontSize = 12.sp, fontWeight = FontWeight.Medium)
                        }
                    }

                    // Server / Domain — optional; left empty the stored/default server is used.
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Server / Domain", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        OutlinedTextField(
                            value = serverAddress,
                            onValueChange = { serverAddress = it },
                            placeholder = { Text("Server / Domain (z. B. smile.schule.intern)", fontSize = 14.sp) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        )
                        if (normalizedServer?.startsWith("http://") == true) {
                            val host = ServerAddress.hostOf(normalizedServer) ?: ""
                            if (!ServerAddress.isLoopbackHost(host)) {
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Icon(
                                        Icons.Default.Warning,
                                        contentDescription = null,
                                        tint = Color(0xFFFB923C),
                                        modifier = Modifier.size(14.dp),
                                    )
                                    Text(
                                        "Achtung: unverschlüsselte HTTP-Verbindung — Zugangsdaten werden im Klartext übertragen. Nur im vertrauenswürdigen Netz verwenden.",
                                        color = Color(0xFFFB923C),
                                        fontSize = 11.sp,
                                    )
                                }
                            }
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Benutzername / Kürzel", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        OutlinedTextField(
                            value = username,
                            onValueChange = { username = it },
                            placeholder = { Text("z. B. mes oder Lehrerkürzel", fontSize = 14.sp) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Next),
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        )
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Passwort", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        OutlinedTextField(
                            value = password,
                            onValueChange = { password = it },
                            placeholder = { Text("Passwort eingeben", fontSize = 14.sp) },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { performLogin() }),
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        )
                    }

                    Button(
                        onClick = { performLogin() },
                        enabled = !isLoading && canSubmit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(52.dp),
                        shape = RoundedCornerShape(14.dp),
                    ) {
                        if (isLoading) {
                            CircularProgressIndicator(color = Color.White, modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
                        } else {
                            Icon(Icons.Default.ArrowCircleRight, contentDescription = null)
                            Spacer(modifier = Modifier.size(10.dp))
                            Text("Anmelden", fontWeight = FontWeight.Bold)
                        }
                    }

                    if (hasSaved) {
                        Button(
                            onClick = { performBiometricLogin() },
                            enabled = !isLoading,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp),
                            shape = RoundedCornerShape(14.dp),
                        ) {
                            Icon(Icons.Default.Face, contentDescription = null, modifier = Modifier.size(22.dp))
                            Spacer(modifier = Modifier.size(8.dp))
                            Text("Mit $biometricLabel anmelden", fontWeight = FontWeight.SemiBold)
                        }
                    }

                    HorizontalDivider(color = Color.White.copy(alpha = 0.10f))

                    Box(
                        modifier = Modifier.fillMaxWidth(),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (passwordResetEnabled) {
                            TextButton(
                                onClick = { showPasswordResetSheet = true },
                                enabled = !isLoading,
                            ) {
                                Text(
                                    "Passwort vergessen?",
                                    color = Color(0xFFB4C5FF),
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        } else {
                            Text(
                                "Passwort vergessen? Bitte die Schulleitung kontaktieren.",
                                color = Color.White.copy(alpha = 0.6f),
                                fontSize = 13.sp,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
            }
        }
    }

    if (showPasswordResetSheet) {
        ModalBottomSheet(
            onDismissRequest = { showPasswordResetSheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = Color(0xFF1B1F2B),
        ) {
            PasswordResetSheetContent(
                api = api,
                baseUrlOverride = effectiveServerUrl,
                initialIdentifier = username.trim(),
                onDismiss = { showPasswordResetSheet = false },
                onResetCompleted = { notice ->
                    showPasswordResetSheet = false
                    errorMessage = null
                    loginNotice = notice
                },
            )
        }
    }
}

private const val DEFAULT_FORGOT_PASSWORD_NOTICE =
    "Falls ein passendes Konto mit hinterlegter E-Mail-Adresse existiert, wurde ein Link zum Zurücksetzen versendet."

private enum class PasswordResetMode {
    FORGOT,
    RESET,
}

@Composable
private fun PasswordResetSheetContent(
    api: ApiClient,
    baseUrlOverride: String?,
    initialIdentifier: String,
    onDismiss: () -> Unit,
    onResetCompleted: (String) -> Unit,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()

    var mode by remember { mutableStateOf(PasswordResetMode.FORGOT) }
    var identifier by remember(initialIdentifier) { mutableStateOf(initialIdentifier) }
    var tokenInput by remember { mutableStateOf("") }
    var newPassword by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var isSubmitting by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var forgotNotice by remember { mutableStateOf<String?>(null) }

    val canSubmitForgot = identifier.trim().isNotEmpty()

    fun submitForgot() {
        val trimmed = identifier.trim()
        if (trimmed.isEmpty()) {
            errorMessage = "Bitte geben Sie Ihren Benutzernamen oder Ihre E-Mail-Adresse ein."
            return
        }
        errorMessage = null
        forgotNotice = null
        isSubmitting = true
        scope.launch {
            try {
                val result = api.requestPasswordReset(trimmed, serverURL = baseUrlOverride)
                forgotNotice = result.notice?.trim()?.takeIf { it.isNotEmpty() }
                    ?: DEFAULT_FORGOT_PASSWORD_NOTICE
                identifier = ""
                Haptics.run { view.notify(true) }
            } catch (e: Exception) {
                Haptics.run { view.notify(false) }
                errorMessage = e.localizedMessage
                    ?: "Anfrage fehlgeschlagen. Bitte versuchen Sie es später erneut."
            } finally {
                isSubmitting = false
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp)
            .padding(bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        if (mode == PasswordResetMode.FORGOT) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Passwort zurücksetzen",
                    color = Color(0xFFDEE2F2),
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    "Geben Sie Ihren Benutzernamen oder Ihre hinterlegte E-Mail-Adresse ein. Sie erhalten einen 30 Minuten gültigen Link per E-Mail.",
                    color = Color(0xFFC3C6D7),
                    fontSize = 14.sp,
                )
            }

            errorMessage?.let { error ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFFF87171).copy(alpha = 0.14f), RoundedCornerShape(12.dp))
                        .padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171))
                    Text(error, color = Color(0xFFF87171), fontSize = 13.sp, fontWeight = FontWeight.Medium)
                }
            }

            forgotNotice?.let { notice ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF34D399).copy(alpha = 0.14f), RoundedCornerShape(12.dp))
                        .padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Default.CheckCircle, contentDescription = null, tint = Color(0xFF34D399))
                    Text(notice, color = Color(0xFF34D399), fontSize = 13.sp, fontWeight = FontWeight.Medium)
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    "Benutzername oder E-Mail-Adresse",
                    color = Color(0xFFDEE2F2),
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                OutlinedTextField(
                    value = identifier,
                    onValueChange = { identifier = it },
                    placeholder = { Text("z.B. ofj oder vorname.nachname@schule.at", fontSize = 14.sp) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { if (!isSubmitting && canSubmitForgot) submitForgot() }),
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                )
            }

            Button(
                onClick = { submitForgot() },
                enabled = !isSubmitting && canSubmitForgot,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFF2563EB),
                    contentColor = Color(0xFFEEEFFF),
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
                shape = RoundedCornerShape(12.dp),
            ) {
                if (isSubmitting) {
                    CircularProgressIndicator(
                        color = Color.White,
                        modifier = Modifier.size(20.dp),
                        strokeWidth = 2.dp,
                    )
                } else {
                    Icon(Icons.Default.Mail, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.size(8.dp))
                    Text("Link zum Zurücksetzen senden", fontWeight = FontWeight.SemiBold)
                }
            }

            OutlinedButton(
                onClick = {
                    mode = PasswordResetMode.RESET
                    errorMessage = null
                },
                enabled = !isSubmitting,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            ) {
                Icon(Icons.Default.Key, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.size(8.dp))
                Text("Ich habe bereits einen Reset-Token")
            }

            Box(
                modifier = Modifier.fillMaxWidth(),
                contentAlignment = Alignment.Center,
            ) {
                TextButton(onClick = onDismiss, enabled = !isSubmitting) {
                    Icon(
                        Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = null,
                        tint = Color(0xFFC3C6D7),
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(
                        "Zurück zur Anmeldung",
                        color = Color(0xFFC3C6D7),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }

            HorizontalDivider(color = Color.White.copy(alpha = 0.12f))

            Text(
                "Keine E-Mail-Adresse hinterlegt? Bitte die Schulleitung kontaktieren.",
                color = Color(0xFFC3C6D7),
                fontSize = 13.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Neues Passwort festlegen",
                    color = Color(0xFFDEE2F2),
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    "Fügen Sie den Reset-Token oder den vollständigen Link aus der E-Mail ein und wählen Sie ein neues Passwort.",
                    color = Color(0xFFC3C6D7),
                    fontSize = 14.sp,
                )
            }

            errorMessage?.let { err ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFFF87171).copy(alpha = 0.14f), RoundedCornerShape(12.dp))
                        .padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171))
                    Text(err, color = Color(0xFFF87171), fontSize = 13.sp, fontWeight = FontWeight.Medium)
                }
            }

            OutlinedTextField(
                value = tokenInput,
                onValueChange = { tokenInput = it },
                label = { Text("Reset-Token oder Link") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            )
            OutlinedTextField(
                value = newPassword,
                onValueChange = { newPassword = it },
                label = { Text("Neues Passwort (mind. 12 Zeichen)") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            )
            OutlinedTextField(
                value = confirmPassword,
                onValueChange = { confirmPassword = it },
                label = { Text("Neues Passwort wiederholen") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            )

            Button(
                onClick = {
                    val cleanToken = extractResetToken(tokenInput)
                    if (cleanToken.length < 16) {
                        errorMessage = "Bitte geben Sie einen gültigen Reset-Token oder den Link aus der E-Mail ein."
                        return@Button
                    }
                    val validationError = validateNewPassword(newPassword, confirmPassword)
                    if (validationError != null) {
                        errorMessage = validationError
                        return@Button
                    }
                    errorMessage = null
                    isSubmitting = true
                    scope.launch {
                        try {
                            val result = api.confirmPasswordReset(
                                token = cleanToken,
                                newPassword = newPassword,
                                baseUrlOverride = baseUrlOverride,
                            )
                            Haptics.run { view.notify(true) }
                            onResetCompleted(
                                result.notice?.takeIf { it.isNotBlank() }
                                    ?: "Ihr Passwort wurde erfolgreich geändert. Sie können sich jetzt anmelden."
                            )
                        } catch (e: Exception) {
                            Haptics.run { view.notify(false) }
                            errorMessage = e.localizedMessage
                                ?: "Der Link zum Zurücksetzen ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen Link an."
                        } finally {
                            isSubmitting = false
                        }
                    }
                },
                enabled = !isSubmitting,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFF2563EB),
                    contentColor = Color(0xFFEEEFFF),
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
                shape = RoundedCornerShape(12.dp),
            ) {
                if (isSubmitting) {
                    CircularProgressIndicator(color = Color.White, modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                } else {
                    Text("Neues Passwort speichern", fontWeight = FontWeight.SemiBold)
                }
            }

            TextButton(
                onClick = {
                    mode = PasswordResetMode.FORGOT
                    errorMessage = null
                },
                enabled = !isSubmitting,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("Zurück zur Link-Anforderung", color = Color(0xFFC3C6D7))
            }

            Box(
                modifier = Modifier.fillMaxWidth(),
                contentAlignment = Alignment.Center,
            ) {
                TextButton(onClick = onDismiss, enabled = !isSubmitting) {
                    Icon(
                        Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = null,
                        tint = Color(0xFFC3C6D7),
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(
                        "Zurück zur Anmeldung",
                        color = Color(0xFFC3C6D7),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

@Composable
fun ForcePasswordChangeScreen(api: ApiClient, user: at.ac.mstelfs.smile.data.User) {
    val context = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()

    var currentPassword by remember { mutableStateOf("") }
    var newPassword by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var isSaving by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    val canSave = currentPassword.isNotEmpty() && newPassword.length >= 12 && newPassword == confirmPassword

    fun updatePassword() {
        if (newPassword != confirmPassword) {
            errorMessage = "Die neuen Passwörter stimmen nicht überein."
            return
        }
        errorMessage = null
        isSaving = true
        scope.launch {
            try {
                api.changePassword(currentPassword, newPassword)
                CredentialsStore.save(context, user.username, newPassword, api.baseURL)
                Haptics.run { view.notify(true) }
            } catch (e: Exception) {
                Haptics.run { view.notify(false) }
                errorMessage = e.localizedMessage ?: "Fehler"
            } finally {
                isSaving = false
            }
        }
    }

    Scaffold(containerColor = SmileBackground) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(24.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text("Start-Passwort ändern", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Color.White)
            Text(
                "Willkommen, ${user.displayName}! Bitte legen Sie aus Sicherheitsgründen ein persönliches Passwort fest (mindestens 12 Zeichen, Groß-/Kleinbuchstaben und Ziffer).",
                color = Color.White.copy(alpha = 0.6f),
                fontSize = 14.sp,
            )
            errorMessage?.let {
                Text(it, color = Color(0xFFF87171), fontSize = 12.sp)
            }
            OutlinedTextField(
                value = currentPassword,
                onValueChange = { currentPassword = it },
                label = { Text("Bisheriges Start-Passwort") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = newPassword,
                onValueChange = { newPassword = it },
                label = { Text("Neues Passwort (mind. 12 Zeichen)") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = confirmPassword,
                onValueChange = { confirmPassword = it },
                label = { Text("Neues Passwort wiederholen") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = { updatePassword() },
                enabled = !isSaving && canSave,
                modifier = Modifier.fillMaxWidth().height(50.dp),
                shape = RoundedCornerShape(14.dp),
            ) {
                if (isSaving) {
                    CircularProgressIndicator(color = Color.White, modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
                } else {
                    Text("Passwort speichern & weiter", fontWeight = FontWeight.Bold)
                }
            }
            Button(
                onClick = { scope.launch { api.logout() } },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("Abmelden")
            }
        }
    }
}
