package at.ac.mstelfs.smile.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.BuildConfig
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.CredentialsStore
import at.ac.mstelfs.smile.data.NotificationClassSubscription
import at.ac.mstelfs.smile.data.ServerAddress
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.data.WebUntisOutboxItem
import kotlinx.coroutines.launch

// Palette aligned with the approved dark-mode Konto design mockup
private val KontoCardBg = Color(0xFF1A1F2D)
private val KontoCardBorder = Color(0xFF424754).copy(alpha = 0.45f)
private val KontoOnSurface = Color(0xFFDDE2F5)
private val KontoOnSurfaceMuted = Color(0xFFC2C6D6)
private val KontoPrimary = Color(0xFFADC6FF)
private val KontoPrimaryContainer = Color(0xFF4D8EFF)
private val KontoSecondary = Color(0xFF45DFA4)
private val KontoTertiary = Color(0xFFFFB95F)
private val KontoTertiaryBg = Color(0xFFCA8100).copy(alpha = 0.25f)
private val KontoError = Color(0xFFFFB4AB)
private val KontoErrorBg = Color(0xFF93000A).copy(alpha = 0.35f)

@Composable
fun AccountHubSheetContent(
    api: ApiClient,
    user: User,
    viewModel: AccountSettingsViewModel,
    initialDestination: AccountDestination = AccountDestination.Hub,
    onDismiss: () -> Unit,
    onLogout: () -> Unit,
) {
    val context = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val isDemoMode by api.isDemoMode.collectAsState()
    val state by viewModel.uiState.collectAsState()
    var destination by remember(initialDestination) { mutableStateOf(initialDestination) }
    var hasSavedCredentials by remember { mutableStateOf(CredentialsStore.hasSavedCredentials(context)) }

    LaunchedEffect(user.id, user.email, user.webuntisAutoSyncCards, isDemoMode) {
        viewModel.loadHubSummary(user, isDemoMode)
    }

    when (destination) {
        AccountDestination.ReleaseHistory -> {
            ReleaseHistoryContent(onBack = { destination = AccountDestination.Hub })
            return
        }
        AccountDestination.WebUntis -> {
            WebUntisSettingsContent(
                user = user,
                isDemoMode = isDemoMode,
                state = state,
                viewModel = viewModel,
                onBack = { destination = AccountDestination.Hub },
                onDone = onDismiss,
            )
            return
        }
        AccountDestination.Notifications -> {
            NotificationSettingsContent(
                user = user,
                isDemoMode = isDemoMode,
                state = state,
                viewModel = viewModel,
                onBack = { destination = AccountDestination.Hub },
                onDone = onDismiss,
            )
            return
        }
        AccountDestination.RecoveryEmail -> {
            RecoveryEmailContent(
                user = user,
                isDemoMode = isDemoMode,
                state = state,
                viewModel = viewModel,
                onBack = { destination = AccountDestination.Hub },
                onDone = onDismiss,
            )
            return
        }
        AccountDestination.ChangePassword -> {
            ChangePasswordContent(
                user = user,
                isDemoMode = isDemoMode,
                baseURL = api.baseURL,
                state = state,
                viewModel = viewModel,
                onBiometricsUpdated = {
                    hasSavedCredentials = CredentialsStore.hasSavedCredentials(context)
                },
                onBack = { destination = AccountDestination.Hub },
                onDone = onDismiss,
            )
            return
        }
        AccountDestination.Hub -> Unit
    }

    val isStaff = AccountSettingsValidation.canAccessStaffSettings(user)
    val canMutateStaff = AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)
    val docsBaseUrl = if (isDemoMode) null else ServerAddress.normalizeServerURL(api.baseURL)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        // Header
        KontoTopBar(
            title = "Konto",
            onBack = null,
            onDone = onDismiss,
        )

        if (isDemoMode) {
            StatusBanner(
                text = "Demo-Modus: Live-Änderungen für WebUntis, Benachrichtigungen und Sicherheit sind deaktiviert.",
                isError = false,
            )
        } else if (user.viewAs == true) {
            StatusBanner(
                text = "Ansicht als ${user.actUsername ?: user.username} — Konto-Einstellungen sind schreibgeschützt.",
                isError = false,
            )
        }

        // 1. Angemeldetes Konto
        KontoSection(title = "ANGEMELDETES KONTO") {
            KontoValueRow("Name", user.displayName)
            KontoDivider()
            KontoValueRow("Kürzel / Login", user.shortBadge)
            KontoDivider()
            KontoValueRow("Rolle", accountRoleLabel(user.role))
            KontoDivider()
            KontoValueRow("Server", if (isDemoMode) "Demo-Modus (Offline)" else api.baseURL)
        }

        // 2. WebUntis & Sync (staff only)
        if (isStaff) {
            KontoSection(title = "WEBUNTIS & SYNC") {
                val connectionSubtitle = when {
                    isDemoMode -> "Demo-Modus (offline)"
                    state.isLoadingWebUntis && state.webUntisStatus == null -> "Wird geladen…"
                    else -> state.webUntisSummaryText
                }
                val connectionColor = when {
                    isDemoMode -> KontoOnSurfaceMuted
                    state.isWebUntisConnected -> KontoSecondary
                    else -> KontoTertiary
                }
                KontoNavigationRow(
                    title = "WebUntis-Verbindung",
                    subtitle = connectionSubtitle,
                    subtitleColor = connectionColor,
                    onClick = { destination = AccountDestination.WebUntis },
                )
                KontoDivider()
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "Karten automatisch senden",
                        color = KontoOnSurface,
                        fontSize = 15.sp,
                        modifier = Modifier.weight(1f).padding(end = 12.dp),
                    )
                    Switch(
                        checked = state.autoSyncCards,
                        enabled = canMutateStaff && !state.isSavingAutoSync,
                        onCheckedChange = { enabled ->
                            scope.launch {
                                val ok = viewModel.setAutoSyncCards(enabled, user, isDemoMode)
                                Haptics.run { view.notify(ok) }
                            }
                        },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = KontoOnSurface,
                            checkedTrackColor = KontoPrimaryContainer,
                            uncheckedTrackColor = Color(0xFF2F3543),
                        ),
                    )
                }
                if (user.viewAs != true) {
                    KontoDivider()
                    val failedCount = state.webUntisOutbox.failedCount
                    val pendingCount = state.webUntisOutbox.pendingCount
                    KontoNavigationRow(
                        title = "Sync-Postausgang",
                        subtitle = if (isDemoMode) {
                            "Im Demo-Modus nicht aktiv"
                        } else {
                            "Klassenbucheinträge prüfen & erneut senden"
                        },
                        badgeText = when {
                            isDemoMode -> null
                            failedCount > 0 -> "$failedCount fehlgeschlagen"
                            pendingCount > 0 -> "$pendingCount ausstehend"
                            else -> null
                        },
                        onClick = { destination = AccountDestination.WebUntis },
                    )
                }
            }
        }

        // 3. Benachrichtigungen (staff only)
        if (isStaff) {
            KontoSection(title = "BENACHRICHTIGUNGEN") {
                val notifSubtitle = when {
                    isDemoMode -> "Im Demo-Modus deaktiviert"
                    state.isLoadingNotifications && !state.notificationsLoaded -> "Wird geladen…"
                    state.activeNotificationClassCount > 0 -> {
                        val prefix = "${state.activeNotificationClassCount} Klassen aktiv"
                        val emailPart = state.notificationEmail.takeIf { it.isNotBlank() }
                        when {
                            state.hasWeeklyDigestActive && emailPart != null ->
                                "$prefix · Wochenbericht an $emailPart"
                            emailPart != null -> "$prefix · $emailPart"
                            else -> prefix
                        }
                    }
                    else -> "Keine aktiven Benachrichtigungen"
                }
                KontoNavigationRow(
                    title = "E-Mail-Benachrichtigungen",
                    subtitle = notifSubtitle,
                    onClick = { destination = AccountDestination.Notifications },
                )
            }
        }

        // 4. Sicherheit
        KontoSection(title = "SICHERHEIT") {
            if (isStaff) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            viewModel.resetRecoveryEmailDraft(user)
                            destination = AccountDestination.RecoveryEmail
                        }
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = "Wiederherstellungs-E-Mail",
                        color = KontoOnSurface,
                        fontSize = 15.sp,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = user.email?.takeIf { it.isNotBlank() } ?: "Nicht hinterlegt",
                        color = KontoOnSurfaceMuted,
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Icon(
                        Icons.Default.ChevronRight,
                        contentDescription = null,
                        tint = KontoOnSurfaceMuted,
                        modifier = Modifier.size(20.dp),
                    )
                }
                KontoDivider()
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        viewModel.clearPasswordForm()
                        destination = AccountDestination.ChangePassword
                    }
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(
                    Icons.Default.Lock,
                    contentDescription = null,
                    tint = KontoOnSurfaceMuted,
                    modifier = Modifier.size(18.dp),
                )
                Text(
                    text = "Passwort ändern",
                    color = KontoOnSurface,
                    fontSize = 15.sp,
                    modifier = Modifier.weight(1f),
                )
                Icon(
                    Icons.Default.ChevronRight,
                    contentDescription = null,
                    tint = KontoOnSurfaceMuted,
                    modifier = Modifier.size(20.dp),
                )
            }

            if (hasSavedCredentials) {
                KontoDivider()
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            CredentialsStore.clear(context)
                            hasSavedCredentials = false
                            Haptics.run { view.notify(false) }
                        }
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "Gespeicherte biometrische Daten löschen",
                        color = KontoError,
                        fontSize = 15.sp,
                    )
                }
            }
        }

        // 5. Über SMILE
        KontoSection(title = "ÜBER SMILE") {
            KontoValueRow("App-Version", BuildConfig.VERSION_NAME)
            KontoDivider()
            KontoNavigationRow(
                title = "Versionsverlauf",
                subtitle = null,
                onClick = { destination = AccountDestination.ReleaseHistory },
            )
        }

        // 6. Hilfe & Support
        KontoSection(title = "HILFE & SUPPORT") {
            if (docsBaseUrl != null) {
                KontoActionRow(
                    icon = Icons.AutoMirrored.Filled.MenuBook,
                    label = "Benutzerhandbuch (PDF)",
                    onClick = { openExternalLink(context, "$docsBaseUrl/docs/SMILE_Benutzerhandbuch.pdf") },
                )
                KontoDivider()
                KontoActionRow(
                    icon = Icons.Default.Description,
                    label = "Bewertungs-Guide (PDF)",
                    onClick = { openExternalLink(context, "$docsBaseUrl/docs/SMILE_Bewertungs_Guide.pdf") },
                )
                KontoDivider()
                KontoActionRow(
                    icon = Icons.AutoMirrored.Filled.HelpOutline,
                    label = "FAQ & Support-Seite",
                    onClick = { openExternalLink(context, "$docsBaseUrl/docs/support.html") },
                )
                KontoDivider()
            }
            KontoActionRow(
                icon = Icons.Default.Email,
                label = "Support per E-Mail (smile@ms-telfs.at)",
                onClick = { openExternalLink(context, "mailto:smile@ms-telfs.at") },
            )
        }

        // 7. Abmelden
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(KontoCardBg)
                .border(1.dp, KontoCardBorder, RoundedCornerShape(14.dp))
                .clickable(onClick = onLogout)
                .padding(vertical = 14.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Abmelden",
                color = KontoError,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
            )
        }

        Spacer(modifier = Modifier.height(12.dp))
    }
}

// MARK: - WebUntis & Sync Sub-View

@Composable
private fun WebUntisSettingsContent(
    user: User,
    isDemoMode: Boolean,
    state: AccountSettingsUiState,
    viewModel: AccountSettingsViewModel,
    onBack: () -> Unit,
    onDone: () -> Unit,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val canMutate = AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)
    var showSecret by remember { mutableStateOf(false) }
    var confirmDisconnect by remember { mutableStateOf(false) }
    var confirmClearFailed by remember { mutableStateOf(false) }

    LaunchedEffect(user.id, isDemoMode) {
        viewModel.loadWebUntis(user, isDemoMode)
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        KontoTopBar(title = "WebUntis & Sync", onBack = onBack, onDone = onDone)

        if (isDemoMode) {
            StatusBanner("Demo-Modus: WebUntis-Verbindung und Postausgang sind deaktiviert.", isError = false)
        } else if (user.viewAs == true) {
            StatusBanner("Ansicht als ${user.actUsername ?: user.username} — Änderungen und Postausgang sind schreibgeschützt.", isError = false)
        }

        state.webUntisError?.let { StatusBanner(it, isError = true) }
        state.webUntisSuccess?.let { StatusBanner(it, isError = false, isSuccess = true) }

        // Connection Status Card
        KontoSection(title = "VERBINDUNGSSTATUS") {
            val linked = state.webUntisAccount?.takeIf { it.connected }?.account
            val status = state.webUntisStatus
            Column(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (linked != null) "Persönlich verbunden"
                        else if (status?.connected == true) "Verbunden (Dienstkonto)"
                        else "Nicht verbunden",
                        color = if (state.isWebUntisConnected) KontoSecondary else KontoTertiary,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 15.sp,
                    )
                    if (state.isLoadingWebUntis) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    } else if (!isDemoMode) {
                        IconButton(
                            onClick = { scope.launch { viewModel.loadWebUntis(user, isDemoMode) } },
                            modifier = Modifier.size(28.dp),
                        ) {
                            Icon(Icons.Default.Refresh, contentDescription = "Aktualisieren", tint = KontoPrimary)
                        }
                    }
                }
                if (linked != null) {
                    linked.teacherShort?.takeIf { it.isNotBlank() }?.let {
                        KontoCompactDetail("Lehrkraft-Kürzel", it)
                    }
                    KontoCompactDetail("Benutzername", linked.username)
                    linked.school?.takeIf { it.isNotBlank() }?.let {
                        KontoCompactDetail("Schule", it)
                    }
                    linked.server?.takeIf { it.isNotBlank() }?.let {
                        KontoCompactDetail("Server", it)
                    }
                } else if (status != null) {
                    status.school?.takeIf { it.isNotBlank() }?.let {
                        KontoCompactDetail("Schule", it)
                    }
                    status.server?.takeIf { it.isNotBlank() }?.let {
                        KontoCompactDetail("Server", it)
                    }
                    status.error?.takeIf { it.isNotBlank() }?.let {
                        Text(it, color = KontoError, fontSize = 12.sp)
                    }
                }

                if (linked != null && canMutate) {
                    Spacer(modifier = Modifier.height(4.dp))
                    OutlinedButton(
                        onClick = { confirmDisconnect = true },
                        enabled = !state.isDisconnectingWebUntis,
                        border = BorderStroke(1.dp, KontoError.copy(alpha = 0.6f)),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = KontoError),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        if (state.isDisconnectingWebUntis) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = KontoError)
                            Spacer(modifier = Modifier.width(8.dp))
                        }
                        Text("Verbindung trennen")
                    }
                }
            }
        }

        // Connect / Update personal WebUntis credentials
        if (canMutate) {
            val isAlreadyLinked = state.webUntisAccount?.connected == true
            KontoSection(title = if (isAlreadyLinked) "ZUGANGSDATEN AKTUALISIEREN" else "WEBUNTIS VERBINDEN") {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedTextField(
                        value = state.connectServer,
                        onValueChange = { viewModel.updateConnectServer(it) },
                        label = { Text("Server (optional)") },
                        placeholder = { Text("z. B. kratos.webuntis.com") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = state.connectSchool,
                        onValueChange = { viewModel.updateConnectSchool(it) },
                        label = { Text("Schule (optional)") },
                        placeholder = { Text("Schulname in WebUntis") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = state.connectUsername,
                        onValueChange = { viewModel.updateConnectUsername(it) },
                        label = { Text("WebUntis-Benutzername") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = state.connectSecret,
                        onValueChange = { viewModel.updateConnectSecret(it) },
                        label = { Text("WebUntis-Passwort") },
                        singleLine = true,
                        visualTransformation = if (showSecret) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = {
                            IconButton(onClick = { showSecret = !showSecret }) {
                                Icon(
                                    if (showSecret) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                    contentDescription = if (showSecret) "Verbergen" else "Anzeigen",
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Button(
                        onClick = {
                            scope.launch {
                                val ok = viewModel.connectWebUntis(user, isDemoMode)
                                Haptics.run { view.notify(ok) }
                            }
                        },
                        enabled = !state.isConnectingWebUntis &&
                            state.connectUsername.isNotBlank() &&
                            state.connectSecret.isNotEmpty(),
                        colors = ButtonDefaults.buttonColors(containerColor = KontoPrimaryContainer),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        if (state.isConnectingWebUntis) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                            Spacer(modifier = Modifier.width(8.dp))
                        }
                        Text(if (isAlreadyLinked) "Verbindung aktualisieren" else "Mit WebUntis verbinden")
                    }
                }
            }
        }

        // Card Auto-Sync Toggle
        KontoSection(title = "AUTOMATISCHE SYNCHRONISATION") {
            Row(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                    Text("Karten automatisch senden", color = KontoOnSurface, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                    Text(
                        "Verhaltenskarten automatisch als Klassenbucheintrag an WebUntis spiegeln.",
                        color = KontoOnSurfaceMuted,
                        fontSize = 12.sp,
                    )
                }
                Switch(
                    checked = state.autoSyncCards,
                    enabled = canMutate && !state.isSavingAutoSync,
                    onCheckedChange = { enabled ->
                        scope.launch {
                            val ok = viewModel.setAutoSyncCards(enabled, user, isDemoMode)
                            Haptics.run { view.notify(ok) }
                        }
                    },
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = KontoOnSurface,
                        checkedTrackColor = KontoPrimaryContainer,
                        uncheckedTrackColor = Color(0xFF2F3543),
                    ),
                )
            }
        }

        // Sync Outbox (hidden in viewAs)
        if (user.viewAs != true) {
            val outbox = state.webUntisOutbox
            KontoSection(title = "SYNC-POSTAUSGANG") {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = if (outbox.items.isEmpty()) {
                                "Keine offenen oder fehlgeschlagenen Einträge."
                            } else {
                                "${outbox.failedCount} fehlgeschlagen · ${outbox.pendingCount} ausstehend"
                            },
                            color = if (outbox.failedCount > 0) KontoTertiary else KontoOnSurfaceMuted,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }

                    if (canMutate && outbox.failedCount > 0) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Button(
                                onClick = {
                                    scope.launch {
                                        val ok = viewModel.retryAllOutbox(user, isDemoMode)
                                        Haptics.run { view.notify(ok) }
                                    }
                                },
                                enabled = !state.isMutatingOutbox && outbox.canRetryAny,
                                colors = ButtonDefaults.buttonColors(containerColor = KontoPrimaryContainer),
                                modifier = Modifier.weight(1f),
                            ) {
                                Text("Alle erneut senden", fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            OutlinedButton(
                                onClick = { confirmClearFailed = true },
                                enabled = !state.isMutatingOutbox,
                                border = BorderStroke(1.dp, KontoError.copy(alpha = 0.6f)),
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = KontoError),
                                modifier = Modifier.weight(1f),
                            ) {
                                Text("Fehlgeschl. löschen", fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }

                    outbox.items.forEach { item ->
                        OutboxEntryCard(
                            item = item,
                            canMutate = canMutate,
                            isBusy = state.mutatingOutboxItemId == item.id || state.isMutatingOutbox,
                            onRetry = {
                                scope.launch {
                                    val ok = viewModel.retryOutboxItem(item.id, user, isDemoMode)
                                    Haptics.run { view.notify(ok) }
                                }
                            },
                            onDiscard = {
                                scope.launch {
                                    val ok = viewModel.discardOutboxItem(item.id, user, isDemoMode)
                                    Haptics.run { view.notify(ok) }
                                }
                            },
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))
    }

    if (confirmDisconnect) {
        AlertDialog(
            onDismissRequest = { confirmDisconnect = false },
            title = { Text("WebUntis-Verbindung trennen?") },
            text = { Text("Ihr persönliches WebUntis-Konto wird von SMILE getrennt. Abwesenheiten und Klassenbucheinträge stehen danach ggf. nicht mehr zur Verfügung.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmDisconnect = false
                    scope.launch {
                        val ok = viewModel.disconnectWebUntis(user, isDemoMode)
                        Haptics.run { view.notify(ok) }
                    }
                }) {
                    Text("Trennen", color = KontoError, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmDisconnect = false }) { Text("Abbrechen") }
            },
        )
    }

    if (confirmClearFailed) {
        AlertDialog(
            onDismissRequest = { confirmClearFailed = false },
            title = { Text("Fehlgeschlagene Einträge verwerfen?") },
            text = { Text("Alle fehlgeschlagenen Einträge im WebUntis-Postausgang werden dauerhaft entfernt und nicht mehr synchronisiert.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmClearFailed = false
                    scope.launch {
                        val ok = viewModel.clearFailedOutbox(user, isDemoMode)
                        Haptics.run { view.notify(ok) }
                    }
                }) {
                    Text("Verwerfen", color = KontoError, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmClearFailed = false }) { Text("Abbrechen") }
            },
        )
    }
}

@Composable
private fun OutboxEntryCard(
    item: WebUntisOutboxItem,
    canMutate: Boolean,
    isBusy: Boolean,
    onRetry: () -> Unit,
    onDiscard: () -> Unit,
) {
    val isFailed = item.status == "failed"
    val statusLabel = when (item.status) {
        "failed" -> "Fehlgeschlagen"
        "processing" -> "Wird gesendet"
        else -> "Ausstehend"
    }
    val statusColor = if (isFailed) KontoError else KontoTertiary

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xFF121724))
            .border(1.dp, KontoCardBorder, RoundedCornerShape(10.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val titleParts = listOfNotNull(
                item.pupilName?.takeIf { it.isNotBlank() },
                item.className?.takeIf { it.isNotBlank() },
            )
            Text(
                text = titleParts.joinToString(" · ").ifEmpty { item.kind.ifEmpty { "Klassenbucheintrag" } },
                color = KontoOnSurface,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = statusLabel,
                color = statusColor,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
        val metaParts = listOfNotNull(
            item.date?.takeIf { it.isNotBlank() },
            item.time?.takeIf { it.isNotBlank() },
            item.eventKind?.takeIf { it.isNotBlank() },
            "Versuche ${item.attempts}/${item.maxAttempts}",
        )
        Text(metaParts.joinToString(" · "), color = KontoOnSurfaceMuted, fontSize = 11.sp)
        item.text?.takeIf { it.isNotBlank() }?.let {
            Text(it, color = KontoOnSurface, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        item.lastError?.takeIf { it.isNotBlank() }?.let {
            Text(it, color = KontoError, fontSize = 12.sp)
        }
        if (canMutate && (item.status == "failed" || item.status == "pending")) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (item.canRetry) {
                    TextButton(onClick = onRetry, enabled = !isBusy) {
                        Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Erneut senden", fontSize = 12.sp)
                    }
                }
                TextButton(onClick = onDiscard, enabled = !isBusy) {
                    Icon(Icons.Default.Delete, contentDescription = null, tint = KontoError, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Verwerfen", color = KontoError, fontSize = 12.sp)
                }
            }
        }
    }
}

// MARK: - E-Mail-Benachrichtigungen Sub-View

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NotificationSettingsContent(
    user: User,
    isDemoMode: Boolean,
    state: AccountSettingsUiState,
    viewModel: AccountSettingsViewModel,
    onBack: () -> Unit,
    onDone: () -> Unit,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val canMutate = AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)

    LaunchedEffect(user.id, isDemoMode) {
        viewModel.loadNotifications(user, isDemoMode)
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        KontoTopBar(title = "E-Mail-Benachrichtigungen", onBack = onBack, onDone = onDone)

        if (isDemoMode) {
            StatusBanner("Demo-Modus: E-Mail-Benachrichtigungen können nicht geändert werden.", isError = false)
        } else if (user.viewAs == true) {
            StatusBanner("Ansicht als ${user.actUsername ?: user.username} — Benachrichtigungen sind schreibgeschützt.", isError = false)
        }

        state.notificationError?.let { StatusBanner(it, isError = true) }
        state.notificationSuccess?.let { StatusBanner(it, isError = false, isSuccess = true) }

        KontoSection(title = "ZIEL-E-MAIL-ADRESSE") {
            Column(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    "Eigene Meldungen pro Klasse zusammenstellen. Die Adresse wird ohne Bestätigung gespeichert. E-Mails enthalten Schüler*innennamen und Notizen.",
                    color = KontoOnSurfaceMuted,
                    fontSize = 12.sp,
                )
                OutlinedTextField(
                    value = state.notificationEmail,
                    onValueChange = { viewModel.updateNotificationEmail(it) },
                    enabled = canMutate,
                    label = { Text("E-Mail-Adresse") },
                    placeholder = { Text("name@ms-telfs.at") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Done),
                    modifier = Modifier.fillMaxWidth(),
                )
                val recovery = user.email?.trim()?.takeIf { it.isNotEmpty() }
                if (canMutate && recovery != null && !recovery.equals(state.notificationEmail.trim(), ignoreCase = true)) {
                    TextButton(onClick = { viewModel.updateNotificationEmail(recovery) }) {
                        Text("Wiederherstellungs-E-Mail übernehmen ($recovery)", fontSize = 12.sp)
                    }
                }
            }
        }

        KontoSection(title = "KLASSEN & EREIGNISSE") {
            if (state.isLoadingNotifications && state.notificationClasses.isEmpty()) {
                Box(
                    modifier = Modifier.fillMaxWidth().padding(24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
                }
            } else if (state.notificationClasses.isEmpty()) {
                Text(
                    text = if (isDemoMode) "Im Demo-Modus sind keine Klassen-Abos verfügbar." else "Keine Klassen gefunden.",
                    color = KontoOnSurfaceMuted,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(16.dp),
                )
            } else {
                Column(modifier = Modifier.fillMaxWidth()) {
                    state.notificationClasses.forEachIndexed { index, sub ->
                        if (index > 0) KontoDivider()
                        NotificationClassCard(
                            subscription = sub,
                            enabled = canMutate,
                            onToggle = { flagKey, checked ->
                                viewModel.toggleNotificationFlag(sub.classId, flagKey, checked)
                            },
                        )
                    }
                }
            }
        }

        if (canMutate) {
            Button(
                onClick = {
                    scope.launch {
                        val ok = viewModel.saveNotifications(user, isDemoMode)
                        Haptics.run { view.notify(ok) }
                    }
                },
                enabled = !state.isSavingNotifications && !state.isLoadingNotifications,
                colors = ButtonDefaults.buttonColors(containerColor = KontoPrimaryContainer),
                modifier = Modifier.fillMaxWidth(),
            ) {
                if (state.isSavingNotifications) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                    Spacer(modifier = Modifier.width(8.dp))
                }
                Text("Benachrichtigungen speichern")
            }
        }

        Spacer(modifier = Modifier.height(12.dp))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NotificationClassCard(
    subscription: NotificationClassSubscription,
    enabled: Boolean,
    onToggle: (NotificationFlagKey, Boolean) -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            text = "Klasse ${subscription.className}",
            color = KontoOnSurface,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            NotificationToggleChip("Grün", subscription.green, Color(0xFF22C55E), enabled) {
                onToggle(NotificationFlagKey.Green, it)
            }
            NotificationToggleChip("Gelb", subscription.yellow, Color(0xFFEAB308), enabled) {
                onToggle(NotificationFlagKey.Yellow, it)
            }
            NotificationToggleChip("Rot", subscription.red, Color(0xFFEF4444), enabled) {
                onToggle(NotificationFlagKey.Red, it)
            }
            NotificationToggleChip("Auszeit", subscription.timeout, Color(0xFFFB923C), enabled) {
                onToggle(NotificationFlagKey.Timeout, it)
            }
            NotificationToggleChip("Cooldown", subscription.cooldown, Color(0xFF22D3EE), enabled) {
                onToggle(NotificationFlagKey.Cooldown, it)
            }
            NotificationToggleChip("Wochenbericht", subscription.weeklyDigest, Color(0xFFA78BFA), enabled) {
                onToggle(NotificationFlagKey.WeeklyDigest, it)
            }
        }
    }
}

@Composable
private fun NotificationToggleChip(
    label: String,
    checked: Boolean,
    accent: Color,
    enabled: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    val bg = if (checked) accent.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.05f)
    val border = if (checked) accent.copy(alpha = 0.75f) else KontoCardBorder
    val textColor = if (checked) KontoOnSurface else KontoOnSurfaceMuted
    Row(
        modifier = Modifier
            .clip(CircleShape)
            .background(bg, CircleShape)
            .border(1.dp, border, CircleShape)
            .clickable(enabled = enabled) { onCheckedChange(!checked) }
            .padding(horizontal = 11.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .size(7.dp)
                .background(if (checked) accent else KontoOnSurfaceMuted.copy(alpha = 0.35f), CircleShape),
        )
        Text(label, color = textColor, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    }
}

// MARK: - Wiederherstellungs-E-Mail Sub-View

@Composable
private fun RecoveryEmailContent(
    user: User,
    isDemoMode: Boolean,
    state: AccountSettingsUiState,
    viewModel: AccountSettingsViewModel,
    onBack: () -> Unit,
    onDone: () -> Unit,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val canMutate = AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)
    val hasExistingEmail = !user.email.isNullOrBlank()

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        KontoTopBar(title = "Wiederherstellungs-E-Mail", onBack = onBack, onDone = onDone)

        if (isDemoMode) {
            StatusBanner("Demo-Modus: Wiederherstellungs-E-Mail kann nicht geändert werden.", isError = false)
        } else if (user.viewAs == true) {
            StatusBanner("Ansicht als ${user.actUsername ?: user.username} — schreibgeschützt.", isError = false)
        }

        state.recoveryEmailError?.let { StatusBanner(it, isError = true) }
        state.recoveryEmailSuccess?.let { StatusBanner(it, isError = false, isSuccess = true) }

        KontoSection(title = "PASSWORT-WIEDERHERSTELLUNG") {
            Column(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = if (user.role == "admin") {
                        "Administrator-Konten können kein Self-Service-Passwort-Reset nutzen. Sie können die Adresse dennoch als Kontakt hinterlegen."
                    } else {
                        "Diese E-Mail-Adresse wird verwendet, wenn Sie Ihr Passwort zurücksetzen müssen."
                    },
                    color = KontoOnSurfaceMuted,
                    fontSize = 13.sp,
                )
                OutlinedTextField(
                    value = state.recoveryEmailDraft,
                    onValueChange = { viewModel.updateRecoveryEmailDraft(it) },
                    enabled = canMutate,
                    label = { Text("Wiederherstellungs-E-Mail") },
                    placeholder = { Text("name@ms-telfs.at") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Done),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (canMutate) {
                    Button(
                        onClick = {
                            scope.launch {
                                val ok = viewModel.saveRecoveryEmail(user, isDemoMode)
                                Haptics.run { view.notify(ok) }
                            }
                        },
                        enabled = !state.isSavingRecoveryEmail,
                        colors = ButtonDefaults.buttonColors(containerColor = KontoPrimaryContainer),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        if (state.isSavingRecoveryEmail) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                            Spacer(modifier = Modifier.width(8.dp))
                        }
                        Text("Speichern")
                    }
                    if (hasExistingEmail) {
                        OutlinedButton(
                            onClick = {
                                scope.launch {
                                    val ok = viewModel.clearRecoveryEmail(user, isDemoMode)
                                    Haptics.run { view.notify(ok) }
                                }
                            },
                            enabled = !state.isSavingRecoveryEmail,
                            border = BorderStroke(1.dp, KontoError.copy(alpha = 0.6f)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = KontoError),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Wiederherstellungs-E-Mail entfernen")
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))
    }
}

// MARK: - Voluntary Password Change Sub-View

@Composable
private fun ChangePasswordContent(
    user: User,
    isDemoMode: Boolean,
    baseURL: String,
    state: AccountSettingsUiState,
    viewModel: AccountSettingsViewModel,
    onBiometricsUpdated: () -> Unit,
    onBack: () -> Unit,
    onDone: () -> Unit,
) {
    val context = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val canMutate = AccountSettingsValidation.canMutateAccountSettings(user, isDemoMode)
    var showPasswords by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        KontoTopBar(title = "Passwort ändern", onBack = onBack, onDone = onDone)

        if (isDemoMode) {
            StatusBanner("Demo-Modus: Passwortänderungen sind deaktiviert.", isError = false)
        } else if (user.viewAs == true) {
            StatusBanner("Ansicht als ${user.actUsername ?: user.username} — Passwortänderung ist schreibgeschützt.", isError = false)
        }

        state.passwordError?.let { StatusBanner(it, isError = true) }
        state.passwordSuccess?.let { StatusBanner(it, isError = false, isSuccess = true) }

        KontoSection(title = "NEUES PASSWORT FESTLEGEN") {
            Column(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    "Mindestens 12 Zeichen, Groß-/Kleinbuchstaben und Ziffer. Gespeicherte biometrische Anmeldedaten werden automatisch aktualisiert oder zurückgesetzt.",
                    color = KontoOnSurfaceMuted,
                    fontSize = 12.sp,
                )
                val visual = if (showPasswords) VisualTransformation.None else PasswordVisualTransformation()
                OutlinedTextField(
                    value = state.currentPassword,
                    onValueChange = { viewModel.updateCurrentPassword(it) },
                    enabled = canMutate,
                    label = { Text("Aktuelles Passwort") },
                    singleLine = true,
                    visualTransformation = visual,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = state.newPassword,
                    onValueChange = { viewModel.updateNewPassword(it) },
                    enabled = canMutate,
                    label = { Text("Neues Passwort") },
                    singleLine = true,
                    visualTransformation = visual,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = state.confirmPassword,
                    onValueChange = { viewModel.updateConfirmPassword(it) },
                    enabled = canMutate,
                    label = { Text("Neues Passwort bestätigen") },
                    singleLine = true,
                    visualTransformation = visual,
                    trailingIcon = {
                        IconButton(onClick = { showPasswords = !showPasswords }) {
                            Icon(
                                if (showPasswords) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                contentDescription = if (showPasswords) "Verbergen" else "Anzeigen",
                            )
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
                if (canMutate) {
                    Button(
                        onClick = {
                            val nextPassword = state.newPassword
                            scope.launch {
                                val ok = viewModel.changePassword(user, isDemoMode)
                                if (ok && CredentialsStore.hasSavedCredentials(context)) {
                                    // Clear first so a Keystore auth failure can never leave stale credentials behind.
                                    CredentialsStore.clear(context)
                                    CredentialsStore.save(context, user.username, nextPassword, baseURL)
                                    onBiometricsUpdated()
                                }
                                Haptics.run { view.notify(ok) }
                            }
                        },
                        enabled = !state.isSavingPassword &&
                            state.currentPassword.isNotEmpty() &&
                            state.newPassword.isNotEmpty() &&
                            state.confirmPassword.isNotEmpty(),
                        colors = ButtonDefaults.buttonColors(containerColor = KontoPrimaryContainer),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        if (state.isSavingPassword) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                            Spacer(modifier = Modifier.width(8.dp))
                        }
                        Text("Passwort ändern")
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))
    }
}

// MARK: - Shared Konto UI primitives

@Composable
private fun KontoTopBar(
    title: String,
    onBack: (() -> Unit)?,
    onDone: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(modifier = Modifier.width(64.dp), contentAlignment = Alignment.CenterStart) {
            if (onBack != null) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Zurück", tint = KontoPrimary)
                }
            }
        }
        Text(
            text = title,
            color = KontoOnSurface,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Box(modifier = Modifier.width(64.dp), contentAlignment = Alignment.CenterEnd) {
            TextButton(onClick = onDone) {
                Text("Fertig", color = KontoPrimary, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun KontoSection(
    title: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text = title,
            color = KontoOnSurfaceMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.6.sp,
            modifier = Modifier.padding(horizontal = 12.dp),
        )
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(KontoCardBg)
                .border(1.dp, KontoCardBorder, RoundedCornerShape(14.dp)),
            content = content,
        )
    }
}

@Composable
private fun KontoDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 16.dp),
        thickness = 1.dp,
        color = KontoCardBorder,
    )
}

@Composable
private fun KontoValueRow(label: String, value: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 13.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = KontoOnSurface, fontSize = 15.sp)
        Text(
            value,
            color = KontoOnSurfaceMuted,
            fontSize = 14.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun KontoCompactDetail(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, color = KontoOnSurfaceMuted, fontSize = 13.sp)
        Text(value, color = KontoOnSurface, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun KontoNavigationRow(
    title: String,
    subtitle: String?,
    subtitleColor: Color = KontoOnSurfaceMuted,
    badgeText: String? = null,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(title, color = KontoOnSurface, fontSize = 15.sp, modifier = Modifier.weight(1f))
                if (badgeText != null) {
                    Box(
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(KontoTertiaryBg, CircleShape)
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                    ) {
                        Text(badgeText, color = KontoTertiary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            if (subtitle != null) {
                Text(
                    subtitle,
                    color = subtitleColor,
                    fontSize = 13.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Icon(
            Icons.Default.ChevronRight,
            contentDescription = null,
            tint = KontoOnSurfaceMuted,
            modifier = Modifier.size(20.dp),
        )
    }
}

@Composable
private fun KontoActionRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(icon, contentDescription = null, tint = KontoPrimary, modifier = Modifier.size(18.dp))
        Text(label, color = KontoOnSurface, fontSize = 14.sp, modifier = Modifier.weight(1f))
        Icon(Icons.Default.ChevronRight, contentDescription = null, tint = KontoOnSurfaceMuted, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun StatusBanner(
    text: String,
    isError: Boolean,
    isSuccess: Boolean = false,
) {
    val bg = when {
        isError -> KontoErrorBg
        isSuccess -> KontoSecondary.copy(alpha = 0.16f)
        else -> KontoTertiaryBg
    }
    val fg = when {
        isError -> KontoError
        isSuccess -> KontoSecondary
        else -> KontoTertiary
    }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Text(text = text, color = fg, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    }
}

private fun openExternalLink(context: Context, uriString: String) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uriString)))
    } catch (_: ActivityNotFoundException) {
        // No browser or mail client available on this device.
    }
}

private fun accountRoleLabel(role: String): String = when (role) {
    "admin" -> "Administrator"
    "head_teacher" -> "Schulleitung"
    "teacher" -> "Lehrperson"
    "pupil" -> "Schüler*in"
    else -> role
}
