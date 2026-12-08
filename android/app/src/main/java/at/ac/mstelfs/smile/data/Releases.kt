package at.ac.mstelfs.smile.data

import android.content.Context

// MARK: - Data

data class AppReleaseNote(
    val kind: Kind,
    val title: String,
    val text: String,
) {
    enum class Kind(val label: String) {
        Feature("Neu"),
        Improvement("Verbessert"),
        Fix("Behoben"),
    }
}

data class AppRelease(
    val version: String,
    val date: String,
    val title: String,
    val summary: String,
    val notes: List<AppReleaseNote>,
)

/**
 * App-side changelog. Add the new release at the top when the app version is
 * bumped in `app/build.gradle.kts`; the one-time notice is keyed to `all[0].version`.
 * Keep in sync with `ios/SMILE/Views/ReleaseNotesView.swift`.
 */
object AppReleases {
    val all: List<AppRelease> = listOf(
        AppRelease(
            version = "2.1.2",
            date = "24.11.2026",
            title = "Server-Adresse direkt beim Login",
            summary = "Server/Domain, Benutzername und Passwort werden gemeinsam auf dem Gerät gespeichert; das Schul-Zertifikat wird nur für die konfigurierte Adresse vertraut.",
            notes = listOf(
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Server / Domain als Login-Feld",
                    "Domain oder IP (z. B. smile.schule.intern oder 172.16.1.11) direkt im Anmeldeformular eingeben — https:// wird automatisch ergänzt und die Adresse auf dem Gerät gespeichert. Explizit eingegebenes http:// (z. B. http://smiletelfs.dpdns.org:3000) ist für lokale/private Adressen und DDNS-Anbieter erlaubt und wird mit einem Warnhinweis versehen.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Login-Daten auf dem Gerät gespeichert",
                    "Server, Benutzername und Passwort werden nach erfolgreicher Anmeldung auf dem Gerät hinterlegt. Fingerabdruck / Gesichtserkennung meldet nur noch gegen den Server an, für den die Zugangsdaten gespeichert wurden.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Improvement,
                    "Schul-CA nur für den konfigurierten Server",
                    "Das eingebettete interne CA-Zertifikat wird nur noch für die eingestellte Server-Adresse als zusätzlicher Vertrauensanker verwendet, nicht mehr für beliebige Hosts.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Improvement,
                    "Immer aktuelle Serverdaten",
                    "Anfragen umgehen den lokalen Antwort-Cache; ein nicht erreichbarer Server beim Session-Check meldet nicht mehr fälschlich ab.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Fix,
                    "Kleinere Korrekturen",
                    "Fehler beim Abschließen eines Time-Outs erscheinen direkt im Dialog; „Ansicht als“-Sitzungen zeigen ein schreibgeschütztes Banner; doppeltes Laden der Klasse beim Start vermieden.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Fix,
                    "HTTP-Server über DDNS erreichbar",
                    "Explizit als http:// eingegebene Adressen (z. B. http://smiletelfs.dpdns.org:3000) werden akzeptiert, sofern sie lokal/privat oder ein unterstützter DDNS-Dienst sind; passende Ausnahmen in der Netzwerkkonfiguration.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Improvement,
                    "SMILE-Logo in der App",
                    "Das offizielle SMILE-Logo (Regenbogen-Schriftzug) erscheint auf dem Login-Bildschirm und als App-Icon.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Improvement,
                    "Schlankes Login, klare Tabs",
                    "Die Anmeldung besteht nur noch aus Server/Domain (leer = gespeicherter Standard-Server), Benutzername und Passwort; Zugangsdaten werden automatisch sicher auf dem Gerät gespeichert. Unten sind nur noch Schulalltag, Lernwerkstatt und Schulstatistik.",
                ),
            ),
        ),
        AppRelease(
            version = "2.1.1",
            date = "15.11.2026",
            title = "Gesamt-Bewertung, Verhaltensprofil & Sicherheit",
            summary = "Mehrfachfach-Einstufung direkt im Gesamt-Modus, Verhaltensstufe in der Schülerhistorie und gehärtete Anmeldung.",
            notes = listOf(
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Gesamt-Modus in Bewertung",
                    "Neuer Chip „🌟 Gesamt“ bei mehreren Fächern, um Bewertungen gebündelt für alle Fächer zu vergeben und abzugeben.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Verhaltensstufe & Maßnahmen",
                    "Die Schüler-Historie zeigt nun aktuelle Verhaltensstufe, Rang, Verhaltensnote und dokumentierte pädagogische Maßnahmen.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Improvement,
                    "Automatische Badge-Aktualisierung",
                    "Der Lernwerkstatt-Zähler aktualisiert sich alle 30 Sekunden sowie sofort beim Zurückkehren in die App.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Fix,
                    "Keychain, Face ID & Server-URL",
                    "Biometrische Zugangsdaten werden mit aktuellem Biometrie-Schutz gesichert und benutzerdefinierte Server-URLs strenger geprüft.",
                ),
            ),
        ),
        AppRelease(
            version = "2.1.0",
            date = "12.11.2026",
            title = "Alle Klassen, Bewertung & Live-Aktualisierung",
            summary = "Die App deckt jetzt den Schulalltag deutlich breiter ab: schulweite Verhaltensübersicht, Einstufung pro Fach und automatische Aktualisierung.",
            notes = listOf(
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Alle Klassen",
                    "Schulweite Verhaltensübersicht mit Klassenauswahl und denselben fünf Schnellaktionen wie im Schulalltag.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Bewertung in der App",
                    "Rangvorschlag pro Schüler*in und Fach setzen, abgeben und vor der Frist wieder zurückziehen.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Live-Aktualisierung",
                    "Schulalltag und Alle-Klassen-Ansicht aktualisieren sich alle 30 Sekunden; Ziehen zum Aktualisieren bleibt erhalten.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Improvement,
                    "Versionsverlauf",
                    "Neue Änderungen erscheinen einmalig nach dem Update; alle Versionen sind im Konto-Menü nachlesbar.",
                ),
            ),
        ),
        AppRelease(
            version = "2.0.0",
            date = "07.11.2026",
            title = "Erste native SMILE-App",
            summary = "Schulalltag, Lernwerkstatt und Schulstatistik als native App.",
            notes = listOf(
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Native App",
                    "Drei Bereiche mit biometrischer Anmeldung, verschlüsselter Gerätespeicherung und eingebettetem Schul-CA-Zertifikat.",
                ),
                AppReleaseNote(
                    AppReleaseNote.Kind.Feature,
                    "Karten & Lernwerkstatt",
                    "Grün, Gelb, Rot, Time-Out und Cool-Down direkt aus dem Unterricht vergeben.",
                ),
            ),
        ),
    )

    val latest: AppRelease get() = all[0]
}

/** Remembers which release a teacher has already dismissed on this device. */
object ReleaseNotesStore {
    private fun seenKey(username: String): String =
        "smile_android_whatsnew_${AppReleases.latest.version}_${username.lowercase()}"

    fun hasSeen(ctx: Context, username: String): Boolean =
        ctx.getSharedPreferences(ApiClient.PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(seenKey(username), false)

    fun markSeen(ctx: Context, username: String) {
        ctx.getSharedPreferences(ApiClient.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putBoolean(seenKey(username), true).apply()
    }
}
