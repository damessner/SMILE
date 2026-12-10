# SMILE — Native iOS / iPadOS App (`ios/`)

Die native SMILE App für **iPadOS & iOS (ab Version 17.0)** ist in **Swift & SwiftUI** geschrieben und greift direkt auf die SMILE REST-API (`https://172.16.1.11` bzw. `https://smile.schule.intern`) zu. Aktuelle App-Version: **2.1.2**.

Die App ist **kein Web-Wrapper**: keine `WKWebView`, keine gebündelten HTML/JS-Dateien. Alle Daten laufen über `URLSession` gegen dieselben `/api`-Endpunkte wie die Web-App.

---

## Funktionsumfang für Lehrpersonen

1. **Anmeldung & Sicherheit (`LoginView` & `KeychainBiometricsService`):**
   - **Schlankes Login-Formular (ab 2.1.2):** nur **Server/Domain, Benutzername und Passwort** plus Anmelden-Button (Face-ID-Button erscheint, sobald Zugangsdaten gespeichert sind). Das Server-Feld bleibt leer, solange keine Adresse eingegeben wird — dann gilt der gespeicherte/Standard-Server. Eine eingegebene bare Domain (`smile.schule.intern`, `172.16.1.11:3000`) wird automatisch um `https://` ergänzt. Explizit eingegebenes `http://` (z. B. `http://smiletelfs.dpdns.org:3000`) ist nur für Loopback-/private Adressen (inkl. `.local`) und die in `APIClient.insecureHTTPDomainSuffixes` freigegebenen DDNS-Anbieter erlaubt — diese Liste muss mit den `NSExceptionDomains` in `Info.plist` synchron bleiben, sonst blockiert ATS die unverschlüsselte Verbindung. Bei unverschlüsseltem HTTP zeigt das Login-Formular einen Warnhinweis. `https://smiletelfs.dpdns.org` funktioniert mit dem eingebetteten internen CA-Zertifikat, sofern Caddy dafür ein Zertifikat mit dieser Domain ausstellt (sonst `http://smiletelfs.dpdns.org:3000` verwenden, sofern der Port weitergeleitet wird).
   - **SMILE-Logo:** Der offizielle Regenbogen-Schriftzug (`SmileLogo.imageset`, aus `logo-vector-clean.svg` gerendert) erscheint im Login-Kopf; das App-Icon zeigt das S-Glyph auf dunklem Grund (PNGs im `AppIcon.appiconset`, lokal mit `@resvg/resvg-js` erzeugt).
   - **Alles auf dem Gerät gespeichert:** Server-Adresse und letzter Benutzername liegen in `UserDefaults`, das Passwort biometrie-geschützt in der iOS Keychain — zusammen mit der Server-Adresse, für die es gilt. Face ID / Touch ID meldet daher nur gegen den Server an, für den die Zugangsdaten gespeichert wurden; beim Wechsel der Adresse wird die Sitzung zurückgesetzt.
   - **Face ID / Touch ID:** Nach der ersten Anmeldung werden die Zugangsdaten verschlüsselt in der iOS Keychain gespeichert und können im Unterricht per Face ID oder Touch ID entsperrt werden.
   - **Integriertes Schul-Zertifikat (`InternalCATrustDelegate`):** Das interne Caddy Root-CA-Zertifikat (`smile-internal-ca.cer`) ist direkt im App-Bundle eingebettet und wird per `SecTrustSetAnchorCertificates` validiert — allerdings **nur für den Host der konfigurierten Server-Adresse**, nicht für beliebige Hosts. Dadurch vertraut die App `https://172.16.1.11` und `https://smile.schule.intern` automatisch, sobald sie als Server eingetragen sind.
   - **Start-Passwort-Wechsel (`ForcePasswordChangeView`):** Unterstützt den verpflichtenden Erstpasswort-Wechsel direkt in der App.
   - **Session-Cookies:** Authentifizierung wie im Browser über `HTTPCookieStorage`; bei `401` wird die Sitzung geräumt, bei reinen Netzwerkfehlern bleibt eine bestehende Sitzung bestehen. Alle Anfragen umgehen den URLSession-Cache (`reloadIgnoringLocalCacheData`), damit die 30-Sekunden-Aktualisierung frische Daten sieht.

2. **Schulalltag (`SchulalltagView`):**
   - **Automatische Stundenerkennung:** Liest `/api/timetable/current` aus, zeigt die laufende Unterrichtsstunde (Stunde, Uhrzeit, Klasse, Fach, Raum) als Banner an und wählt automatisch die aktuelle Klasse vor.
   - **Schülerkacheln mit Rangfarben** inkl. Karten-Abstufungen.
   - **5 Live-Zähler + 5 Schnellaktionen:** Grün, Gelb, Rot, Time-Out, Cool-Down.
   - **Nachtrag vergangener Stunden:** rückwirkende Time-Out-Einträge (Datum + Unterrichtsstunde).
   - **Karten-Historie & Widerruf:** Tippen auf einen Namen öffnet die Historie; Karten lassen sich per Swipe widerrufen.
   - **Auto-Refresh:** aktualisiert die offene Klasse und den Lernwerkstatt-Zähler alle 30 Sekunden (zusätzlich zu Pull-to-Refresh).

3. **Lernwerkstatt (`LernwerkstattView`):**
   - Live-Übersicht aller aktuellen Time-Outs/Cool-Downs inkl. Badge-Zähler.
   - **1-Tap Abschließen** mit optionaler Rückmeldungs-Notiz.
   - Umschalter zwischen aktiven Fällen und Verlauf, Auto-Refresh alle 30 Sekunden.

4. **Schulstatistik (`SchoolStatisticsView`):**
   - Standardmäßig **„Alle Klassen (Schulweit)"** (`selectedClassId = "all"`).
   - Faktenbasiert: Verteilungsbalken, zeitliche Verteilung, Klassenübersicht, durchsuchbare Schülertabelle.

5. **Konto & Versionsverlauf (`MainTabView`/`ReleaseNotesView`):**
   - Konto-Sheet mit Name, Rolle, Server, App-Version.
   - **Versionsverlauf** mit allen App-Releases.
   - Nach einem Update erscheint einmalig „Was ist neu?" (Key pro Version und Benutzer*in in `UserDefaults`).

> **Tab-Leiste:** Nur **Schulalltag, Lernwerkstatt und Schulstatistik**. Die Tabs
> „Bewertung" und „Alle Klassen" wurden entfernt (die entsprechenden Views
> `BewertungView.swift` / `SchoolWideBehaviorView.swift` sind gelöscht; Bewertung
> und schulweite Verhaltensübersicht bleiben im Web).

---

## Projektstruktur

```text
ios/
├── project.yml                         # XcodeGen Projektdefinition
└── SMILE/
    ├── Info.plist                      # iOS Berechtigungen (Face ID, Orientierungen)
    ├── SMILEApp.swift                  # App-Einstiegspunkt & Session-Check
    ├── Models/
    │   └── Models.swift                # Codable-Modelle passend zum Fastify-Backend
    ├── Services/
    │   ├── APIClient.swift             # URLSession + Cookie-Auth + Caddy Root-CA Pinning
    │   ├── KeychainBiometricsService.swift # iOS Keychain + Face ID / Touch ID
    │   └── Haptics.swift               # Natives haptisches Feedback
    ├── Views/
    │   ├── LoginView.swift             # Login, Face ID & Startpasswort-Änderung
    │   ├── MainTabView.swift           # Tabs, Konto-Menü, Update-Hinweis
    │   ├── SchulalltagView.swift       # Unterrichts-Ansicht, Zähler & Kartenvergabe
    │   ├── LernwerkstattView.swift     # Aktive Time-Outs/Cool-Downs & Abschluss
    │   ├── SchoolStatisticsView.swift  # Faktenbasierte Schul- & Klassenstatistik
    │   └── ReleaseNotesView.swift      # „Was ist neu?" & Versionsverlauf
    └── Resources/
        ├── Assets.xcassets/            # AppIcon (S-Glyph), SmileLogo (Wortmarke), AccentColor
        └── smile-internal-ca.cer       # Eingebettetes Caddy Root-CA Zertifikat
```

---

## Veröffentlichung einer neuen Version

1. `ios/project.yml` → `MARKETING_VERSION` für neue Releases manuell erhöhen (synchron mit `ios/SMILE/Views/ReleaseNotesView.swift` und `android/app/build.gradle.kts`). `CURRENT_PROJECT_VERSION` in `ios/project.yml` bleibt als Basiswert (Baseline) bestehen; im CI-Workflow wird `CFBundleVersion` bei jedem Lauf automatisch streng monoton aus `Basiswert + github.run_number` berechnet und per `xcodebuild archive` überschrieben (keine automatischen Versions-Commits auf `main`). Für manuelle Recovery-Läufe unterstützt `workflow_dispatch` optional das Eingabefeld `build_number`.
2. In `ios/SMILE/Views/ReleaseNotesView.swift` oben in `AppReleases.all` den neuen Release ergänzen (Version muss zu `MARKETING_VERSION` passen). Der einmalige Hinweis erscheint danach automatisch bei allen Lehrpersonen.
3. Die App nutzt bewusst dieselben Endpunkte wie das Web – keine Server-Änderung nötig.

---

## Noch nicht in der App (Roadmap)

Bewusst noch im Web, weil dort Konferenz- und Verwaltungs-Workflows liegen:

- Vollständiges 18-Kriterien-Raster inkl. Kommentar-Autosave (iPad-Querformat)
- Konferenzmodus / Notenbeschluss und Gesamtexport
- Schülerverwaltung, Konten- und Wiederherstellungs-Administration
- Offline-Zwischenspeicher und Push-Benachrichtigungen
- MDM-vorbelegte Server-Adresse (die manuelle Eingabe im Login-Formular ist bereits umgesetzt; MDM-Vorbelegung bleibt als Ergänzung offen)

---

## Kompilieren & Bereitstellen (2 Wege)

### Weg A: Automatischer Cloud-Build über GitHub Actions (ohne Mac vor Ort)
Die Datei [`.github/workflows/ios-build.yml`](../.github/workflows/ios-build.yml) baut, signiert und veröffentlicht die iOS-App bei jedem qualifizierenden Push auf `main` (Änderungen unter `ios/**` oder am Workflow) bzw. per `workflow_dispatch` automatisch auf einem **`xcode-27`-Runner** (macOS 26 + Xcode 27 / iOS 27 SDK):
1. Berechnet automatisch eine streng monoton steigende Build-Nummer (`CURRENT_PROJECT_VERSION` = Basiswert aus `ios/project.yml` + `github.run_number`, oder manueller `build_number`-Override bei `workflow_dispatch`).
2. Generiert `SMILE.xcodeproj` mit `xcodegen` und prüft die Kompilierung im iOS-Simulator (`Release`).
3. Archiviert (`xcodebuild archive` mit überschriebener `CURRENT_PROJECT_VERSION`), exportiert die signierte `SMILE.ipa`, erzeugt die SHA-256-Prüfsumme (`SMILE.ipa.sha256`) sowie eine Build-Provenance-Attestierung (`actions/attest-build-provenance`) und lädt die App nach TestFlight hoch.
4. Speichert pro erfolgreichem Lauf das Artefakt **`SMILE-ipa-<MARKETING_VERSION>-build-<BUILD_NUMBER>`** (`SMILE.ipa` + `SMILE.ipa.sha256`) sowie **`SMILE-xcodeproj`** unter dem Reiter **Actions** auf GitHub (Aufbewahrungsdauer gemäß Repository-Einstellung, standardmäßig 90 Tage).

Heruntergeladene Release-IPAs lassen sich lokal mit folgenden Befehlen verifizieren:
```bash
shasum -a 256 -c SMILE.ipa.sha256
gh attestation verify SMILE.ipa --repo damessner/SMILE
```

### Weg B: Lokal auf einem Mac mit Xcode
```bash
cd ios
brew install xcodegen
xcodegen generate
open SMILE.xcodeproj
```
In Xcode:
1. Unter **Signing & Capabilities** das Apple-Konto der Schule (**Signing Team**) auswählen.
2. Für direkten Test auf einem per USB/WLAN verbundenen Lehrer-iPad: Gerät oben auswählen und **Run (`⌘R`)** drücken.
3. Für **Microsoft Intune** Verteilung: **Product → Archive → Distribute App → Enterprise / Custom App** wählen, um die signierte `SMILE.ipa` zu exportieren und in Intune unter **Apps → iOS/iPadOS → Line-of-business app** hochzuladen.
