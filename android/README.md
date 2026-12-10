# SMILE — Native Android App (`android/`)

Native Android-Äquivalent der iOS-App (`ios/`): **Kotlin + Jetpack Compose (Material 3)**,
kein Web-Wrapper. Die App greift über OkHttp direkt auf dieselben `/api`-Endpunkte des
SMILE-Servers zu wie die Web-App und die iOS-App. Aktuelle Version: **2.1.2** (versionCode 8 —
synchron zu `ios/project.yml`).

## Funktionsumfang (paritätisch zur iOS-App 2.1.2)

1. **Anmeldung & Sicherheit**
   - Schlankes Login: **Server/Domain, Benutzername, Passwort**. Leerer Server = gespeicherter/Standard-Server (`https://172.16.1.11`). Bare Domains bekommen automatisch `https://`; explizites `http://` ist nur für lokale/private Adressen und die DDNS-Anbieter aus `ServerAddress.insecureHTTPDomainSuffixes` erlaubt (diese Liste ist mit `res/xml/network_security_config.xml` synchronisiert).
   - **Biometrische Anmeldung:** Zugangsdaten werden nach dem Login mit einem Android-Keystore-Schlüssel (AES/GCM, `BIOMETRIC_STRONG` erforderlich — kein Geräte-PIN/-Passwort-Fallback, invalidiert bei neuer Biometrie-Registrierung) verschlüsselt in den SharedPreferences abgelegt — Äquivalent zum iOS-Keychain-Eintrag mit `biometryCurrentSet`. Der gespeicherte Server wird geprüft, bevor das Passwort gegen einen anderen Server verwendet wird.
   - **Eingebettetes Schul-CA-Zertifikat:** `app/src/main/assets/smile-internal-ca.cer` (identisch zur iOS-Datei) wird als zusätzlicher Vertrauensanker verwendet — **nur für den Host der konfigurierten Server-Adresse** (`HostScopedTrustManager` in `ApiClient.kt`, Äquivalent zu `InternalCATrustDelegate`).
   - **Netzwerksicherheit:** `network_security_config.xml` verweigert Klartext-HTTP global, erlaubt ihn nur für die whitelisteten DDNS-Domains. Hinweis: Android kann Klartext zu nackten IP-Adressen nicht per Config erlauben — dafür ist `https://` zu verwenden.
   - **Start-Passwort-Wechsel** direkt in der App (`ForcePasswordChangeScreen`).
   - **Session-Cookies** persistiert über einen CookieJar in SharedPreferences; bei `401` wird die Sitzung geräumt, reine Netzwerkfehler melden nicht ab. Alle Anfragen umgehen den Cache (`CacheControl.FORCE_NETWORK`).
   - **Demo-Modus** für App-Review: Login `apple-review` / `SmileReview2026!` — In-Memory-Demo-Backend (`DemoReviewService.kt`).
2. **Schulalltag:** automatische Stundenerkennung (`/api/timetable/current`) mit Banner, Klassenauswahl, Rang-Filter, Suche, Schülerzeilen mit Rangfarbe + 5 Live-Zählern + 5 Schnellaktionen (Grün/Gelb/Rot/Time-Out/Cool-Down), Notiz-Dialog, Nachtrag vergangener Stunden (Datum + Stunde), Historie pro Schüler*in inkl. Verhaltensstufe & Widerruf, Auto-Refresh alle 30 s.
3. **Lernwerkstatt:** aktive Fälle vs. Verlauf, 1-Tap-Abschluss mit optionaler Rückmeldung, Auto-Refresh alle 30 s, Badge am Tab.
4. **Schulstatistik:** standardmäßig „Alle Klassen (Schulweit)“, KPI-Kacheln, Farbverteilungsbalken, Wochentag-/Stunden-Verteilung, Klassenübersicht, durchsuchbare Schülertabelle mit Filtern.
5. **Konto & Versionsverlauf:** Konto-Sheet (Name, Kürzel, Rolle, Server, App-Version, biometrische Daten löschen, Abmelden), „Was ist neu?“-Hinweis einmalig pro Version, kompletter Versionsverlauf (`AppReleases` in `data/Releases.kt` — mit `ios/SMILE/Views/ReleaseNotesView.swift` synchron halten).

## Projektstruktur

```text
android/
├── settings.gradle.kts / build.gradle.kts / gradle.properties
├── gradle/wrapper/                  # Gradle 8.10.2 Wrapper
└── app/
    ├── build.gradle.kts             # AGP 8.7.3, Kotlin 2.0.21, Compose BOM 2024.11.00
    └── src/main/
        ├── AndroidManifest.xml
        ├── assets/smile-internal-ca.cer        # Schul-CA (identisch zu iOS)
        ├── java/at/ac/mstelfs/smile/
        │   ├── SmileApplication.kt / MainActivity.kt
        │   ├── data/                            # Models, ApiClient, DemoReviewService,
        │   │                                    # ServerAddress, CredentialsStore, Releases
        │   └── ui/                              # LoginScreen, MainScreen, SchulalltagScreen,
        │                                        # LernwerkstattScreen, StatisticsScreen, …
        └── res/                                 # Icons (aus iOS-AppIcon), Logo, network_security_config
```

## Build

Voraussetzungen: JDK 17 und Android SDK (cmdline-tools, `platforms;android-35`, `build-tools;35.0.0`).

```bash
# SDK-Pfad eintragen (lokal, gitignored):
echo "sdk.dir=C:/tools/android-sdk" > android/local.properties

cd android
./gradlew assembleDebug      # debug-signiertes APK
./gradlew assembleRelease    # signiertes Release-APK (unsigned ohne android/keystore.properties)
./gradlew bundleRelease      # signiertes AAB für den Google Play Store
```

APKs liegen danach unter `android/app/build/outputs/apk/debug/` bzw. `.../release/`
(`app-release.apk`), das AAB unter `android/app/build/outputs/bundle/release/app-release.aab`.

**Release-Signierung:** `android/keystore.properties` (gitignored, Pfade relativ zu `android/`) anlegen:

```properties
storeFile=smile-upload-key.p12
storePassword=...
keyAlias=smile-upload
keyPassword=...
```

Ohne diese Datei erzeugt `assembleRelease`/`bundleRelease` ein **unsigned** Artefakt (z. B. für CI).

**Play-Store-Submission (App Signing):** Der Upload-Key liegt in `android/smile-upload-key.p12`
(PKCS12, gitignored — niemals committen oder woandershin hochladen). Das **öffentliche** Zertifikat
zum Eintragen in der Play Console ist `android/smile-upload-cert.pem`:

- Paketname: `at.ac.mstelfs.smile`
- Upload-Zertifikat SHA-1: `7C:51:2A:95:74:C0:F6:1D:6F:88:AB:84:01:64:04:A3:FB:5E:A9:EA`
- Upload-Zertifikat SHA-256: `95:0F:AD:5F:64:15:69:F6:35:DA:A3:F7:E4:17:EB:58:B9:3A:74:5F:C8:C4:B3:9C:A8:AC:36:08:8A:AC:BE:E4`

Hochladen in die Play Console: das signierte **AAB** (`app-release.aab`), nicht das APK.
Play App Signing signiert die Auslieferung selbst mit seinem eigenen App-Signing-Key.

## Version erhöhen

1. `app/build.gradle.kts` → `versionName` / `versionCode` erhöhen (parallel zu `ios/project.yml`).
2. Neuen Release oben in `data/Releases.kt` (`AppReleases.all`) eintragen — Version muss zu `versionName` passen.
