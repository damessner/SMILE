# SMILE — Native Android App (`android/`)

Die native SMILE App für **Android (ab Version 8.0 / API 26)** ist in **Kotlin mit Jetpack
Compose (Material 3)** geschrieben und greift direkt auf die SMILE REST-API
(`https://172.16.1.11` bzw. `https://smile.schule.intern`) zu — sie ist das
Android-Äquivalent der iOS-App (`ios/`, SwiftUI). Aktuelle App-Version: **2.1.2**
(versionCode 8, synchron zu `ios/project.yml`).

Die App ist **kein Web-Wrapper**: keine WebView, keine gebündelten HTML/JS-Dateien.
Alle Daten laufen über OkHttp gegen dieselben `/api`-Endpunkte wie die Web-App.

---

## Funktionsumfang für Lehrpersonen (paritätisch zur iOS-App)

1. **Anmeldung & Sicherheit**
   - **Schlankes Login-Formular:** **Server/Domain, Benutzername, Passwort** plus Anmelden-Button; der Biometrie-Button erscheint, sobald Zugangsdaten gespeichert sind. Leerer Server = gespeicherter/Standard-Server (`https://172.16.1.11`). Eine bare Domain/IP (`smile.schule.intern`, `172.16.1.11:3000`) bekommt automatisch `https://`; explizites `http://` (z. B. `http://smiletelfs.dpdns.org:3000`) ist nur für lokale/private Adressen und die DDNS-Anbieter aus `ServerAddress.insecureHTTPDomainSuffixes` erlaubt — diese Liste ist mit `res/xml/network_security_config.xml` synchronisiert (Android verweigert Klartext global, erlaubt ihn nur für diese Domains; Klartext zu nackten IPs kann Android per Config nicht erlauben — dafür `https://` nutzen). Bei unverschlüsseltem HTTP zeigt das Formular einen Warnhinweis.
   - **Biometrische Anmeldung (Fingerabdruck / Gesichtserkennung):** Nach der ersten Anmeldung werden die Zugangsdaten AES-GCM-verschlüsselt mit einem Android-Keystore-Schlüssel abgelegt, der biometrische Authentifizierung pro Zugriff verlangt (`setUserAuthenticationRequired(true)`, invalidiert bei neuer Biometrie-Registrierung) — Äquivalent zum iOS-Keychain-Eintrag mit `biometryCurrentSet`. Gespeichert wird auch die Server-Adresse; das gespeicherte Passwort wird nur gegen den Server verwendet, für den es gespeichert wurde. Entsperrt wird über `BiometricPrompt` mit CryptoObject.
   - **Eingebettetes Schul-Zertifikat:** `app/src/main/assets/smile-internal-ca.cer` (identisch zur iOS-Datei) wird als zusätzlicher Vertrauensanker verwendet — **nur für den Host der konfigurierten Server-Adresse** (`HostScopedTrustManager` in `ApiClient.kt`, Äquivalent zu `InternalCATrustDelegate`). Auf Android hat `Socket` kein `getPeerHost()`, daher wird der Peer über `InetAddress` mit der konfigurierten Host-Adresse verglichen.
   - **Start-Passwort-Wechsel** direkt in der App (`ForcePasswordChangeScreen`).
   - **Session-Cookies** persistiert über einen CookieJar in SharedPreferences (wie `HTTPCookieStorage` auf iOS); bei `401` wird die Sitzung geräumt, reine Netzwerkfehler melden nicht ab. Alle Anfragen umgehen den Cache (`CacheControl.FORCE_NETWORK`).
   - **Demo-Modus** für App-Review: Login `apple-review` / `SmileReview2026!` — In-Memory-Demo-Backend (`DemoReviewService.kt`, Port der iOS-Version).
2. **Schulalltag:** automatische Stundenerkennung (`/api/timetable/current`) mit Banner und automatischer Klassenvorwahl, Klassenauswahl, Rang-Filterchips, Suche, Schülerzeilen mit Rangfarbe + 5 Live-Zählern + 5 Schnellaktionen (Grün/Gelb/Rot/Time-Out/Cool-Down), Notiz-Dialog, **Nachtrag vergangener Stunden** (Datum + Unterrichtsstunde), Historie pro Schüler*in inkl. Verhaltensstufe/Maßnahmen und Karten-Widerruf, Auto-Refresh alle 30 s.
3. **Lernwerkstatt:** aktive Fälle vs. Verlauf (Segmente), 1-Tap-Abschluss mit optionaler Rückmeldung (Fehler erscheinen direkt im Dialog), Auto-Refresh alle 30 s, Badge am Tab (aktualisiert sich alle 30 s und bei App-Rückkehr).
4. **Schulstatistik:** standardmäßig **„Alle Klassen (Schulweit)“**, KPI-Kacheln, Farbverteilungsbalken, Wochentag-/Stunden-Verteilung, Klassenübersicht mit Farbstreifen, durchsuchbare Schülertabelle mit Filtern.
5. **Konto & Versionsverlauf:** Konto-Sheet (Name, Kürzel, Rolle, Server, App-Version, biometrische Daten löschen, Abmelden), „Was ist neu?“-Hinweis einmalig pro Version (Key pro Version + Benutzer in SharedPreferences), kompletter Versionsverlauf (`AppReleases` in `data/Releases.kt` — mit `ios/SMILE/Views/ReleaseNotesView.swift` synchron halten). „Ansicht als“-Sitzungen zeigen ein schreibgeschütztes Banner.

> **Unten nur drei Tabs:** Schulalltag, Lernwerkstatt, Schulstatistik (wie iOS 2.1.x).
> Bewertung und schulweite Verhaltensübersicht bleiben im Web.

---

## Projektstruktur

```text
android/
├── settings.gradle.kts / build.gradle.kts / gradle.properties
├── gradle/wrapper/                         # Gradle 8.10.2
├── README.md                               # Build-Anleitung
└── app/
    ├── build.gradle.kts                    # AGP 8.7.3, Kotlin 2.0.21, Compose BOM 2024.11.00
    └── src/main/
        ├── AndroidManifest.xml             # INTERNET, USE_BIOMETRIC; applicationId at.ac.mstelfs.smile
        ├── assets/smile-internal-ca.cer    # Schul-CA (identisch zu iOS)
        ├── java/at/ac/mstelfs/smile/
        │   ├── SmileApplication.kt / MainActivity.kt
        │   ├── data/                       # Models, ApiClient (OkHttp + Cookies + Host-Scoped-CA),
        │   │                               # ServerAddress, DemoReviewService, CredentialsStore, Releases
        │   └── ui/                         # LoginScreen, MainScreen, SchulalltagScreen,
        │                                   # LernwerkstattScreen, StatisticsScreen, ReleaseNotesScreens, …
        └── res/                            # Icons/Logo (aus den iOS-Assets), network_security_config.xml
```

**Hinweis zur applicationId:** Android-Paketnamen dürfen keine Bindestriche enthalten,
daher `at.ac.mstelfs.smile` (iOS bleibt `at.ac.ms-telfs.smile`).

---

## Kompilieren

Voraussetzungen: JDK 17, Android SDK (cmdline-tools, `platforms;android-35`, `build-tools;35.0.0`).

```bash
echo "sdk.dir=C:/path/to/android-sdk" > android/local.properties   # lokal, gitignored
cd android
./gradlew assembleDebug       # debug-signiertes APK (sofort installierbar)
./gradlew assembleRelease     # minifiziertes Release-APK
```

Artefakte:

- `app/build/outputs/apk/debug/app-debug.apk` (debug-signiert, ~18 MB)
- `app/build/outputs/apk/release/app-release.apk` (minifiziert, signiert, ~2 MB)
- `app/build/outputs/bundle/release/app-release.aab` (signiertes AAB für Google Play, ~4,5 MB)

**Release-Signierung:** `android/keystore.properties` (gitignored, Pfade relativ zu `android/`)
mit `storeFile`, `storePassword`, `keyAlias`, `keyPassword` anlegen — dann signieren
`assembleRelease` und `bundleRelease` mit diesem Key (Upload-Key
`smile-upload-key.p12`, Alias `smile-upload`). Ohne die Datei bleiben die Artefakte
unsigned (für CI-Artefakte). Verteilung z. B. über **Microsoft Intune** (Managed
Google Play / Enterprise-APK), direkt per APK, oder über den **Google Play Store**
(signiertes AAB hochladen; öffentliches Upload-Zertifikat `smile-upload-cert.pem`,
SHA-256 `95:0F:AD:5F:64:15:69:F6:35:DA:A3:F7:E4:17:EB:58:B9:3A:74:5F:C8:C4:B3:9C:A8:AC:36:08:8A:AC:BE:E4`
in der Play Console unter App-Signing eintragen; `.p12` und Passwörter niemals hochladen).

Verifiziert (aapt2/apksigner): `package: name='at.ac.mstelfs.smile' versionCode='8' versionName='2.1.2'`,
minSdk 26, targetSdk 35, Label „SMILE“, CA-Cert in `assets/` enthalten; APK und AAB
mit dem Upload-Key signiert (apksigner/jarsigner gegen obiges Zertifikat geprüft).

---

## Version erhöhen

1. `app/build.gradle.kts` → `versionName` / `versionCode` erhöhen (parallel zu `ios/project.yml`).
2. Neuen Release oben in `data/Releases.kt` (`AppReleases.all`) eintragen — Version muss zu `versionName` passen. Der einmalige „Was ist neu?“-Hinweis erscheint danach automatisch.
3. Die App nutzt dieselben Endpunkte wie das Web — keine Server-Änderung nötig.

---

## Noch nicht in der App (Roadmap, wie iOS)

- Vollständiges 18-Kriterien-Raster inkl. Kommentar-Autosave
- Konferenzmodus / Notenbeschluss und Gesamtexport
- Schülerverwaltung, Konten- und Wiederherstellungs-Administration
- Offline-Zwischenspeicher und Push-Benachrichtigungen
- MDM-vorbelegte Server-Adresse
