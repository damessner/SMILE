# SMILE — Detaillierte Beschreibung der aktuellen Benutzeroberfläche (`currentUI.md`)

Stand: Code-Analyse der Client-Oberfläche (`client/src/`).  
Zweck dieses Dokuments: Vollständige, sachliche Bestandsaufnahme von Aufbau, Design-System, Navigation, Ansichten, Modals und Interaktionsmustern — als gemeinsame Grundlage für einen gezielten Redesign-Vorschlag zur Vereinfachung von Layout und UI.

---

## 1. Überblick & technischer Rahmen

- **Plattform & Stack:** React + TypeScript + Tailwind CSS v4 (`client/src/index.css`), Icons über `lucide-react`, native View-Transitions (`withViewTransition` für Tab-, Klassen- und Statistikwechsel) sowie CSS Container Queries (`.grid-shell`).
- **Zielgeräte & Touch-Ergonomie:** Optimiert für Desktop, Beamer und iPadOS (inkl. Safe-Area-Insets, deaktivierter globaler Textselektion außer `.selectable`, Grobzeiger-Regeln über `pointer-coarse:` und Mindesthöhen von `40px`, `44px` bzw. `56px` für häufige Tippflächen).
- **Wichtigste Hauptansichten (Tabs):**
  1. `Schulalltag` (`Schulalltag.tsx`) — Tagesgeschäft: Karten vergeben, Lernwerkstatt/Time-Out & Cool-Down steuern, Verhaltensprofil öffnen.
  2. `Einstufung` (`BeobachtungsGrid.tsx`) — Periodische Beurteilung (Standard-Tab für Fachlehrer: Schülerliste links, Schnellbewertung & 18-Kriterien-Bogen rechts).
  3. `WebUntis` (`WebUntisView.tsx`) — Stundenplan, Lehrstoff, Abwesenheiten & Klassenbuch.
  4. `Schulstatistik` (`SchoolStatistics.tsx`) — Auswertungen, KPI-Karten, Heatmap, Klassen- und Schülertabellen.
  5. Dazu Vollbild-/Overlay-Workflows: `Konferenz-Modus` (`ConferenceVotingModal.tsx`) und `Time-Out Eskalations-Zentrum` (`TimeoutEscalationModal.tsx`).

---

## 2. Design-System, Farben, Typografie & Themes

Quelle: `client/src/index.css`, `client/src/components/ui/*`

### 2.1 Token-Architektur & Farbwelt
`index.css` definiert ein dreistufiges Token-System (`@theme`, Semantik, Komponenten-Tokens):

- **Dark Mode (Standard):**
  - Ebenen-Staffelung:
    - `surface-0` (`#080b12`): App-Hintergrund / Canvas
    - `surface-1` (`#0e1320`): Standard-Karten und Panels
    - `surface-2` (`#161d2e`): Angehobene Unterflächen, aufgeklappte Details, Track-Hintergründe
    - `surface-3` (`#1e2637`): Popovers, Dialoge und Menüs
  - Akzent & Semantik:
    - `--color-accent`: Warmes Gold/Amber (`#f5b83d`)
    - `--color-positive`: Smaragdgrün (Grüne Karten, „Gut“, Bestätigungen)
    - `--color-caution`: Amber/Gelb (Gelbe Karten, Warnungen)
    - `--color-critical`: Rose/Rot (Rote Karten, „Lehrling“, Time-Out-Warnung, Fehler)
    - `--color-info`: Himmelblau/Sky (Cool-Down, WebUntis, Nebenfächer, „Geselle“ nutzt `blue-*`)
- **Light Mode (`[data-theme='light']`):**
  - Helles Canvas (`#f4f7fb`), weiße Karten (`#ffffff`), tieferes Amber (`#b45309`) als Akzent und abgedunkelte Semantikfarben (z. B. `--color-sky-400: #0284c7`, abgedunkelte Orange-Töne).
  - Technisch wird dies unter anderem über ein Remapping der Tailwind-`slate-*`-Variablen gelöst, sodass ältere Komponenten automatisch mithellen.
- **Force-Dark & Beamer-Modus (`[data-force-dark]`, `[data-mode='beamer']`):**
  - Sobald der `Konferenz-Modus` geöffnet ist, aktiviert `App.tsx` `forceDark(true)`, sodass unabhängig von der persönlichen Theme-Wahl der dunkle Hintergrund erzwungen wird.
  - In der Präsentationsansicht (`data-mode="beamer"`) werden die Schriftgrößen für Beamer-Projektion hochskaliert (bis `--text-3xl: 3rem`).

### 2.2 Typografie & CSS-Bausteine
- **Lesbarkeits-Untergrenze:** `--text-2xs` liegt bei `11px`; Zahlen in Zählern/Tabellen nutzen `.tabular` (`font-variant-numeric: tabular-nums`) gegen Layout-Springen.
- **Globale Utility-/Komponentenklassen in `index.css`:**
  - `.material-bar`: Transluzente Kopfleiste mit `backdrop-filter: saturate(180%) blur(20px)`.
  - `.segmented` / `.segmented-item`: iOS-artige Segment-Leiste (`min-height: 40px`), aktiver Zustand über `aria-current="true"` oder `aria-pressed="true"` in solidem Amber (`--color-accent`).
  - `.surface-1`, `.surface-2`, `.surface-3`: Kartenflächen mit `--color-hairline` bzw. `--color-hairline-strong`.
  - `.icon-button`, `.menu-item`, `.field`, `.scrim`.
  - `.pressable` (`active: scale(0.96)`), `.focus-ring`, `.skeleton` (Shimmer-Animation), `.meter-track` / `.meter-fill`, `.heat-cell` (`color-mix` über `--heat`), `prefers-reduced-motion`.
- **UI-Primitives (`client/src/components/ui/`):** `Button.tsx`, `Chip.tsx`, `Dialog.tsx`, `EmptyState.tsx`, `Meter.tsx`, `Skeleton.tsx`, `useDialogA11y.ts`.
- **Aktueller Migrationsstand (Mischzustand):**
  - `AppHeader.tsx` und `SchoolStatistics.tsx` verwenden bereits stark die neuen Primitives (`surface-1`, `hairline`, `.segmented`, `Button`, `Chip`, `Meter`, `Skeleton`).
  - `Schulalltag.tsx`, `BeobachtungsGrid.tsx`, `WebUntisView.tsx` und viele Modals nutzen weiterhin überwiegend direkte Tailwind-Klassen (`bg-slate-900`, `bg-slate-950/70`, `border-slate-800`, gemischte Radien `rounded-xl`, `rounded-2xl`, `rounded-3xl`).

---

## 3. Globale Navigation & App-Rahmen

Quellen: `client/src/App.tsx`, `client/src/app/components/AppHeader.tsx`, `ClassNavBar.tsx`, `AppBanners.tsx`, `MainContent.tsx`

```text
+-----------------------------------------------------------------------------------+
| [Optional: 👁 Ansicht als <Name> (Nur Lesen)                           Beenden ]  |
+-----------------------------------------------------------------------------------+
| [SMILE Logo] | [Schulalltag|WebUntis|Schulstatistik|(Einstufung)] | [Einstufung]  |
|   (sticky)   |   ...   [● Live Sync] [Konferenz] [Time-Out (N)] [☀/🌙] [?] [User▼]|
+-----------------------------------------------------------------------------------+
| [NUR bei Tab "Einstufung": ClassNavBar — Klassen-Pills (1a KV | 2a D | ... | N S)]|
+-----------------------------------------------------------------------------------+
| [Optional AppBanners: Gelbe-Karten-Fehlerbanner / 🔒 Konferenz-Sperrbanner]       |
+-----------------------------------------------------------------------------------+
| <main className="max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">       |
|   (Aktiver Tab-Inhalt: Schulalltag / BeobachtungsGrid / WebUntis / Statistik)     |
+-----------------------------------------------------------------------------------+
```

### 3.1 `AppHeader.tsx` (Sticky Top-Bar)
- **Linke Seite:**
  - Weiße abgerundete Logo-Pille mit `/smile-logo.svg` (`h-6`, Tour-Anker `data-tour="welcome-logo"`).
  - **Segmented-Navigation (`.segmented`):**
    - `Schulalltag`
    - `WebUntis`
    - `Schulstatistik`
    - `Einstufung` (erscheint in der Leiste nur, wenn `showAllModules` aktiv oder bereits im Tab `bewertung`).
  - **Separater Toggle-Button daneben:** `Einstufung` bzw. `Einstufung aktiv` (`min-h-[40px]`), mit dem das Einstufungsmodul ein- und ausgeblendet bzw. direkt aktiviert werden kann.
- **Rechte Seite:**
  - **Live-Sync-Status:** Kleiner farbiger Punkt (grün/gelb/rot) + Label `Live Sync` (Text ab `xl` sichtbar).
  - **Schulleitung-Schnellbuttons (nur Leadership / MED & SLC):**
    - `Konferenz-Modus` (Amber-Gradient-Button)
    - `Time-Out` (Rose-Gradient-Button mit pulsierendem Zähler-Badge `pendingTimeoutCount`, öffnet `TimeoutEscalationModal`)
  - **`ThemeToggle`:** Umschaltung Dark / Light Mode.
  - **`?`-Button (`.icon-button`):** Öffnet `ReleaseHistoryModal`.
  - **Benutzer- & Tools-Dropdown-Menü:** Zeigt Benutzerkürzel/Namen und enthält:
    - `Schülerverwaltung` (`PupilManagerModal`)
    - `E-Mail-Benachrichtigungen` (`NotificationSettingsModal`)
    - Schulleitung: `Gesamtexport aller Klassen (PDF)` (`AllClassesConferenceExportModal`)
    - Admin/Schulleitung: `Konten verwalten` (`AdminAccountsModal`), `1-Klick Backup herunterladen`
    - Nur Admin: `System-Wiederherstellung` (`AdminRestoreModal`)
    - `Abmelden`

### 3.2 `ClassNavBar.tsx` (nur im Tab `Einstufung`)
- Erscheint direkt unter dem `AppHeader`, sobald `activeTab === 'bewertung'` aktiv ist.
- Horizontal scrollbare Liste aller zugewiesenen Klassen (`min-h-[40px]`):
  - Aktive Klasse: Vollflächig Amber (`bg-amber-500 text-slate-950 ring-2`).
  - Rechts im Button: Fach-Badges (`isCoreSmile` in Amber, sonstige Fächer in Sky) oder violettes `KV`-Badge.
- Rechtsbündig: `{pupilCount} Schüler*innen`.

### 3.3 `AppBanners.tsx` & `viewAs`-Leiste
- **`viewAs`-Leiste (`App.tsx`):** Ganz oben als schmaler Amber-Streifen (`👁 Ansicht als ...`), wenn Schulleitung/Admin eine andere Lehrperson simuliert.
- **Gelbe-Karten-Fehlerbanner:** Rose-Banner mit „Erneut versuchen“, falls das Laden der Mahnstufen fehlschlägt.
- **Konferenz-Sperrbanner:** Rotes Banner mit `🔒`-Hinweis, wenn `isLockedByConference` aktiv ist (schreibende Aktionen in der Einstufung gesperrt).

---

## 4. Anmeldung, Passwortwechsel & Onboarding

Quellen: `client/src/components/LoginModal.tsx`, `AppModals.tsx`

- **Login (`LoginModal.tsx`):**
  - Vollbild-Backdrop mit Blur, zentrierte Karte (`max-w-md bg-slate-900 rounded-3xl`) mit dezenten Amber-/Emerald-Glow-Akzenten in den Ecken.
  - Weiße Logopille mit großem `/smile-logo.svg` (`h-12`), Titel/Untertitel `MS Weissenbach · Beobachtung & Konferenz`.
  - Zwei abgerundete Eingabefelder (`py-3.5 rounded-xl bg-slate-800/80`) für Benutzername und Passwort sowie voller Anmelde-Button.
- **Passwortwechsel (`ForcePasswordChange`):** Erzwingt beim ersten Login oder nach Reset die Vergabe eines neuen Passworts, bevor die Hauptoberfläche erscheint.
- **Hilfe & Versionsverlauf (`ReleaseHistoryModal`):** Manuell über das `?`-Icon im Header (bzw. das Kontomenü auf Mobilgeräten) aufrufbar; zeigt Hilfe-/Support-Links, alle Releases und den Einstieg in die Einführungstour.
- **Interaktive Tour (`OnboardingTour`):** Nutzt `.tour-spot` (`box-shadow: 0 0 0 9999px rgb(2 6 23 / 0.82)`), um einzelne UI-Elemente hervorzuheben.

---

## 5. Hauptansicht 1: „Schulalltag“

Quellen: `client/src/components/Schulalltag.tsx`, `AllClassesBehaviorPanel.tsx`, `SchulalltagActionSheets.tsx`, `PupilProfileModal.tsx`

### 5.1 Aktuelle Struktur (Klassenansicht)

```text
+-----------------------------------------------------------------------------------+
| KOPF-KARTE (bg-slate-900 rounded-2xl):                                            |
|  ● [Klasse 3a]  (22 Schüler*innen)        [Tag, X. Std] [Aktuelle/Nächste Stunde] |
| --------------------------------------------------------------------------------- |
|  Bereich: [Lernwerkstatt (LW) (N)] | [Alle Klassen] [1a][1b][2a][3a●]...          |
|                                               Heute: [1.Std: 3a] [3.Std: 2b] ...  |
+-----------------------------------------------------------------------------------+
| SUCH- & FILTERLEISTE (bg-slate-900 rounded-2xl):                                  |
|  [🔍 Schüler in Klasse suchen...]  [Alle (22)] [● Lehrling] [● Geselle] [● Meister]|
|                                                     Sortieren: [Vorname (A-Z) ▼]  |
+-----------------------------------------------------------------------------------+
| SCHÜLERLISTE (bg-slate-900 rounded-2xl):                                          |
|  Klassenliste (22) | Legende: ● Grün ● Gelb ● Rot ● Time-Out ● Cool-Down | Ränge  |
| --------------------------------------------------------------------------------- |
|  [ ███████ Max Mustermann (Meister) ███████ ] [LW][Mahnst.]                       |
|    (0 Gr | 1 Ge | 0 Ro | 0 TO | 0 CD)   [+Grün][+Gelb][Rot][TIMEOUT][COOL][▾Det]  |
| --------------------------------------------------------------------------------- |
|  [Aufgeklappt: Konferenzinfo · Profil-Button · Aktives TO · Karten-Grid · Notiz]  |
+-----------------------------------------------------------------------------------+
```

### 5.2 Elemente im Detail
1. **Kopf-Karte (`bg-slate-900 rounded-2xl`):**
   - Oben: Pulsierender grüner Live-Punkt, Klassenüberschrift, Schüleranzahl und kompakter Stundenplan-Indikator (`Tag, X. Std` + aktuelle bzw. nächste Stunde).
   - Unten (nach horizontaler Linie): `Bereich:`-Schnellleiste mit:
     - `Lernwerkstatt (LW)` (Amber-Rahmen, ggf. mit pulsierendem rotem Zähler-Badge für aktive Fälle)
     - Trennstrich `|`
     - Optional `Alle Klassen` (Sky-Ton)
     - Klassen-Buttons (`1a`, `2b`, …) — die aktuell laut Stundenplan unterrichtete Klasse trägt einen grünen Punkt.
     - Rechts: `Heute:`-Direktsprünge in die eigenen heutigen Stunden (`1. Std: 3a`, …).
2. **Such-, Filter- & Sortierleiste (eigene Karte):**
   - Freitextsuche (`Schüler in Klasse suchen...`), Rang-Filter (`Alle`, `Lehrling`, `Geselle`, `Meister`) und `<select>` `Sortieren:` mit 7 Sortieroptionen.
3. **Klassenliste & einzelne Schülerzeile (`divide-y`):**
   - Kopfzeile mit Anzahl und inline gesetzter Farb-/Ranglegende.
   - **Jede Schülerzeile besteht aus 3 dicht gepackten Bereichen (12–14 Elemente pro Zeile):**
     1. **Links — Rang-/Namens-Button (`min-h-[56px] rounded-2xl border-2`):** Vollflächig rangfarbiger Button (`bg-amber-400 text-slate-950` für Meister, `bg-blue-600 text-white` für Geselle, `bg-rose-600 text-white` für Lehrling, gestrichelt `slate` für Ausstehend). Ein Klick öffnet direkt das `PupilProfileModal`. Daneben ggf. ein Amber-Badge `LW` (aktuell in Lernwerkstatt) und ein Rose-Schild-Badge `Mahnstufe` (ab ≥2 Gelben Karten) sowie auf Mobilgeräten ein Aufklapp-Chevron.
     2. **Mitte — Zähler-Kapsel (`bg-slate-950/70 rounded-2xl`):** Zeigt **immer alle 5 Zähler-Chips** gleichzeitig (Grün, Gelb, Rot, Time-Out, Cool-Down) — auch wenn der Wert `0` ist.
     3. **Rechts — Aktionsleiste (`min-h-[56px]`):** **5 Quick-Action-Buttons** (`+ Grün`, `+ Gelb`, `Rot`, `TIMEOUT` mit Amber→Rose-Gradient, `COOL-DOWN` in Sky, je `sm:w-[72px]`) plus `Details`-Chevron-Button (`w-11`). Per Tastatur lösen die Tasten `1`–`5` diese Aktionen für die aufgeklappte (bzw. erste) Zeile aus.
   - **Aufgeklappter Detailbereich (`bg-surface-2`):**
     - Zeigt Konferenzbeschluss-/Herabstufungshinweis, Zwischenergebnisse je Fach, den hervorgehobenen Button `Verhaltensprofil & Stufenpyramide`, ggf. eine aktive Time-Out-/Cool-Down-Box mit Auftrag & Uhrzeit, ein 2-spaltiges Grid aller bisherigen `Verhaltenskarten & Vorfälle` (mit Inline-Notizbearbeitung via `CardNoteEditor` und `X`-Button zum Zurücknehmen) sowie ganz unten ein Eingabefeld `Notiz hinzufügen (als grüne Karte erfassen)...`.

### 5.3 Unteransicht „Lernwerkstatt (LW)“
- Kopfleiste mit Zähler `Aktuell im Raum: N` und `Aktualisieren`-Button.
- 2-spaltiges Grid großer aktiver Karten (`border-rose-500/50` für Time-Out mit pulsierendem Badge, `border-sky-500/50` für Cool-Down): Schülername, Klasse, absendende Lehrkraft + Uhrzeit, Box `Arbeitsauftrag der Lehrperson:` (bzw. `Notiz / Beobachtung:`) und voller grüner Button `Arbeitsauftrag erledigt / Zurück in die Klasse` (bzw. `Cool-Down beenden / Zurück in die Klasse`).
- Darunter Liste `Kürzlich erledigte Lernwerkstatt-Einträge (letzte 48 Stunden)`.

### 5.4 Unteransicht „Alle Klassen“ (`AllClassesBehaviorPanel.tsx`)
- Oben 6 kompakte Summenkacheln (`Schüler*innen`, `Grüne Karten`, `Gelbe Karten`, `Rote Karten`, `Time-Outs`, `Cool-Downs`) plus Klassenfilter und Suchbox.
- Darunter eine schulweite Liste mit je einer Zeile pro aktivem Schüler und denselben 5 Schnellaktionen (`Grün`, `Gelb`, `Rot`, `Timeout`, `Cool-Down`).

### 5.5 Action-Sheets & Verhaltensprofil
- **Grün/Gelb-Sheet (`SchulalltagActionSheets.tsx`):** Bottom-/Center-Sheet (`align="sheet"`) mit optionalem Begründungs-Textfeld.
- **Rote-Karte-Modal:** Zweistufiger Dialog mit expliziter Warnung vor Rangverlust/Herabstufung vor endgültiger Bestätigung.
- **Time-Out / Cool-Down-Modal:** Textfeld für Arbeitsauftrag/Notiz sowie Umschalter für einen Nachtrag (Datum bis zu 7 Tage rückwirkend + Unterrichtsstunde).
- **Schüler-Verhaltensprofil (`PupilProfileModal.tsx`):** Großes Modal (`max-w-5xl bg-slate-950 rounded-3xl`) mit Avatar-Initiale, Klasse, Rang-Badge, Verhaltensnote-Badge (`Sehr gut` bis `Wenig zufriedenstellend`), Druck-Button und 3 Tabs:
  1. `Stufenpyramide` (`BehaviorPyramid`)
  2. `Maßnahmen-Dokumentation` (Formular + Liste dokumentierter Stufenmaßnahmen)
  3. `Karten- & Vorfallshistorie`

---

## 6. Hauptansicht 2: „Einstufung / BeobachtungsGrid“

Quellen: `client/src/components/BeobachtungsGrid.tsx`, `client/src/components/beobachtungsGrid/*`

```text
+-----------------------------------------------------------------------------------+
| [AppHeader] + [ClassNavBar (1a | 2a | ...)] + [AppBanners (z.B. Konferenzsperre)] |
+-----------------------------------------------------------------------------------+
| LINKE SPALTE (lg:w-80)         | RECHTE SPALTE (flex-1, max-h-[86vh])             |
| [Offen (N)] [Bewertet (M)]     | [SubjectSwitcher: Gesamt | D | M | E ...]        |
| [Meine Schüler | Ganze Klasse] |--------------------------------------------------|
| [🔍 Suchen...]                 | PupilHeader: Max M. [Meister] [Ranking einreich.]|
|                                |   [Fach-Badge]  [● Gespeichert]                  |
| > Max Mustermann      [Meister]|--------------------------------------------------|
|   Erika Musterfrau    [Geselle]| QuickGradeCard: Schnellbewertung (1-Klick)       |
|   ...                          |   [Lehrling]   [Geselle]   [Meister] [Auto-Weit.]|
|   (ArrowUp / ArrowDown)        | Anmerkung / Begründung (Textarea, 2 Zeilen)      |
|                                | [▾ Beobachtungsbogen (18 Kriterien & Merkmale)]  |
|                                |   -> CriterionRaster (1/2/3 Spalten, 5 Smileys)  |
+-----------------------------------------------------------------------------------+
```

### 6.1 Elemente im Detail
- **Linke Spalte (`PupilSelector.tsx`, `w-full lg:w-80`, `max-h-[44vh] lg:max-h-[86vh]`):**
  - Ordner-Umschalter: `Offen` (Amber) vs. `Bewertet` (Emerald) jeweils mit Zähler-Badge.
  - Bei geteilten Fächern zweiter Umschalter: `Meine Schüler` vs. `Ganze Klasse` (Sky).
  - Suchfeld (filtert nach Name oder Gruppenname) und Tastatur-Navigation per `ArrowUp` / `ArrowDown`.
- **Rechte Spalte (`BeobachtungsGrid.tsx`, `flex-1 bg-slate-900 rounded-3xl max-h-[86vh]`):**
  - **`SubjectSwitcher` (bei mehr als 1 Fach):** Eigene Leiste `Fachauswahl:` mit Button `🌟 Gesamt (alle X Fächer)` und je einem Fach-Button (inkl. Wochenstunden `Xh`).
  - **`PupilHeader`:**
    - Zeile 1: Schülername, berechnete(s) Rang-Badge(s), ggf. `Eingereicht` + `Wieder öffnen`, grüner Hauptbutton `Ranking einreichen` (bzw. `Erneut einreichen`).
    - Zeile 2: Fach-Badge (`🌟 Gesamtbewertung` oder Fachname + Code) und Autosave-Status-Chip (animierter Punkt während Speichern, Zeitstempel oder Fehler).
  - **Scroll-Bereich der rechten Spalte:**
    - **`QuickGradeCard`:** `Schnellbewertung (1-Klick)` mit drei großen Auswahlkarten (`Lehrling`, `Geselle`, `Meister`) + Checkbox `Auto-Weiter` (springt nach Klick automatisch zum nächsten offenen Schüler) und Toast-Feedback.
    - **Kommentarbox:** 2-zeiliges Textfeld `Anmerkung / Begründung für die Konferenz (optional):` (speichert bei `onBlur`).
    - **Zuklappbarer Beobachtungsbogen:** Button `Beobachtungsbogen (18 Kriterien & Merkmale)` öffnet im Akkordeon den **`CriterionRaster`** (`.grid-shell`, reagiert via Container Query auf 1 / 2 / 3 Spalten).
    - Jede Kategorie besitzt eine Schnellfüll-Leiste (`Alle:` 👑, 😊, 😖, 😢, 🔄, ✕). Jede **`CriterionItemCell`** bietet 5 Smiley-Buttons (nochmaliges Klicken löscht Auswahl), Tastaturkürzel `1`–`5` (`0`/Backspace/Delete zum Leeren) sowie einen Live-Soft-Lock-Hinweis (`✏️ [Kürzel] tippt...`), wenn eine Kollegin/ein Kollege gerade am selben Merkmal arbeitet.

---

## 7. Hauptansicht 3: „WebUntis“

Quelle: `client/src/features/webuntis/WebUntisView.tsx`

- **Cockpit-Header (`bg-slate-900 rounded-2xl`):**
  - Titel `WebUntis-Integration` mit Verbindungsstatus-Pill (`MS-Telfs Live`, `Spielwiese`, `Schulweite Ansicht (nur Lesen)` oder `Getrennt`).
  - Rechts: Prominenter Button `Eigenes WebUntis-Konto verknüpfen` (bzw. `WebUntis: <Kürzel>`) zum Öffnen des Account-Wizards + Refresh-Button.
  - Darunter Filterleiste: Klassen-`<select>` (`Alle meine Klassen & Stunden`) und rechts entweder ein Schulwochen-Stepper (`<` Woche `>` `Aktuelle Woche` im Kalender-Modus) oder ein Tages-Picker (`<` `<input type="date">` `>` `Heute`).
- **Kontext-Banner:** Empfehlungsbanner bei noch nicht verknüpftem persönlichem Konto; Fehlerbanner (`dataError` / `saveError`); Outbox-Synchronisationsbanner bei ausstehenden/fehlgeschlagenen Klassenbuch-Spiegelungen (`Erneut senden`).
- **3 Sub-Tabs (aktiver Tab in solidem `bg-sky-500 text-slate-950`):**
  1. **`Stundenplan & Lehrstoff`** (mit eigenem Rechts-Toggle `Wochen-Kalender` vs. `Tages-Liste`)
  2. **`Abwesenheiten`**
  3. **`Klassenbuch & Disziplinar`** (inkl. Modal zum Anlegen neuer Einträge)

---

## 8. Hauptansicht 4: „Schulstatistik“

Quelle: `client/src/components/SchoolStatistics.tsx`

- **Header-Karte (`surface-1 rounded-2xl`):**
  - Titel `Schulstatistik`, rechts `Aktualisieren` und `Drucken / PDF` (`Button`).
  - Darunter horizontal scrollbare `.segmented`-Klassenleiste (`Alle Klassen (Schulweit)` sowie `Klasse 1a`, …). Bei Klassenwechsel cross-fadet der Bereich `.vt-stats`.
- **6 KPI-Karten (`grid-cols-2 sm:grid-cols-3 lg:grid-cols-6`):**
  - `🟢 Grün`, `🟡 Gelb`, `🔴 Rot`, `⏱️ Time-Out`, `❄️ Cool-Down`, `📊 Gesamt`.
- **Globale Verteilungsleiste:** Durchgehender gestapelter `Meter`-Balken mit Prozent-Chips.
- **Klassenübersicht-Tabelle:** Klickbare Zeilen (springt direkt in die gewählte Klasse) mit Spalten je Kartentyp, `Gesamt`, Durchschnitt pro Schüler und Mini-Farbverteilungsbalken.
- **Zeitliche Analyse (2-spaltiges Grid):**
  - `Vorfälle nach Wochentag` (`Montag – Freitag`, Amber-Balken)
  - `Vorfälle nach Unterrichtsstunde` (`1. bis 6. Stunde`, Orange-Balken)
- **Heatmap:** `Wochentag × Unterrichtsstunde` (`.heat-cell` über CSS `--heat` von `surface-0` nach `critical`).
- **Schüler-Detailtabelle:**
  - Suchfeld (`Schüler nach Name suchen...`), `.segmented`-Typfilter (`Alle`, `Mit Einträgen`, `🟢 Grün`, `🟡 Gelb`, `🔴 Rot`, `⏱️ Time-Out`) und `CSV`-Download-Button.
  - Sortierbare Tabelle (mit Emoji-Spaltenköpfen, Farbverteilungs-`Meter` und `ExternalLink`-Button pro Zeile zum Öffnen des `PupilProfileModal`).

---

## 9. Konferenz-Modus, Eskalations-Zentrum & weitere Modals

Quellen: `client/src/app/components/AppModals.tsx`, `ConferenceVotingModal.tsx`, `TimeoutEscalationModal.tsx`

- **Konferenz-Modus (`ConferenceVotingModal.tsx`):**
  - Vollbild-Dialog (`fixed inset-0 w-screen h-screen bg-slate-950`, erzwingt Dark Mode via `forceDark`).
  - **Top-Bar:** Titel `Konferenz-Modus` mit Rollen-Pill (`Schulleitung (MED & SLC)`, `Klassenvorstand` oder `Konferenz`), Klassen-Stepper mit Schnell-Pills (KV-Klassen markiert mit blauem Punkt), Info-Badges (Datum, Lehrkräfteanzahl, `Beschlüsse: X / Y`), View-Mode-Umschalter `Präsentation` (Beamer-Ansicht `data-mode="beamer"`, Schüler für Schüler) vs. `Bearbeiten` (kompakte Klassentabelle), `Gesamtexport (PDF)`, `Alle annehmen` und Schließen-Button.
- **Time-Out Eskalations-Zentrum (`TimeoutEscalationModal.tsx`):**
  - Schulleitungs-Dialog (`Mahnstufen 3, 6, 9...`) mit 2 Tabs: `Offene Eskalationen` (Rose) und `Erledigte Vereinbarungen` (Emerald).
- **Weitere über Header/Klassenansicht erreichbare Modals (`AppModals.tsx`):**
  - `CardDrawer` (Schüler-Karten-Seitenleiste/Drawer)
  - `PupilManagerModal` (Schülerverwaltung)
  - `NotificationSettingsModal` (E-Mail-Benachrichtigungen)
  - `KelPdfModal` (KEL-PDF-Export)
  - `TeacherClassReportModal` (Klassenreport für Lehrkräfte)
  - `AllClassesConferenceExportModal` (Gesamtexport aller Klassen als PDF)
  - `AdminAccountsModal` & `AdminRestoreModal` (Kontenverwaltung & System-Wiederherstellung)

---

## 10. Objektive Bestandsaufnahme: Reibungspunkte für das Redesign

Diese Punkte fallen beim Lesen des aktuellen UI-Codes besonders auf — ohne bereits eine Lösung vorwegzunehmen:

1. **Vertikale Leisten-Stapelung („Chrome-Stacking“):**
   - Im `Schulalltag` liegen vor dem ersten Schüler bis zu **4 Ebenen übereinander**: `AppHeader` → Kopf-Karte mit `Bereich:` + `Heute:` → Such-/Rangfilter-/Sortier-Leiste → Klassenliste-Kopf mit Legende.
   - In der `Einstufung` stapeln sich vor den Bewertungskarten: `AppHeader` → `ClassNavBar` → `SubjectSwitcher` → `PupilHeader`.
2. **Hohe Element- und Klickdichte pro Zeile (`Schulalltag`):**
   - Eine einzelne Schülerzeile enthält gleichzeitig: 1 großen vollfarbigen Namens-/Rang-Button + bis zu 2 Status-Badges + 5 dauerhaft sichtbare Zähler-Chips (auch bei `0`) + 5 Aktionsbuttons + 1 Details-Button = **12 bis 14 Elemente pro Zeile**.
3. **Hohe visuelle Farbsättigung / Konkurrenz um Aufmerksamkeit:**
   - Der Namens-Button ist vollflächig in der Rangfarbe gefüllt (`bg-amber-400`, `bg-blue-600`, `bg-rose-600`), während rechts daneben 5 ebenfalls farbige Zähler und 5 farbige Aktionsbuttons stehen. Im `Schulalltag` liegen außerdem viele permanente Warn-, Gradient- und Puls-Effekte gleichzeitig im Blickfeld.
4. **Vier unterschiedliche Muster für die Klassenauswahl:**
   - `Schulalltag`: Scrollbare Pill-Leiste `Bereich:` in der Kopf-Karte
   - `Einstufung`: Eigene zweite Top-Leiste `ClassNavBar` unter dem Header
   - `WebUntis`: Natives `<select>`-Dropdown
   - `Schulstatistik`: `.segmented`-Leiste in der Header-Karte
5. **Doppelter Einstiegspunkt für `Einstufung`:**
   - Im `AppHeader` gibt es sowohl den optionalen Segment-Tab `Einstufung` als auch direkt daneben den Toggle-Button `Einstufung` / `Einstufung aktiv`.
6. **Gemischte Design-Sprache & Icon-/Emoji-Nutzung:**
   - Ein Teil der App nutzt bereits die neuen Tokens (`surface-1`, `hairline`, `Button`, `Chip`, `.segmented`), ein großer Teil (`Schulalltag`, `BeobachtungsGrid`, `WebUntisView`) noch ältere `bg-slate-*`/`border-slate-*`-Klassen und unterschiedliche Rundungen (`rounded-xl`, `rounded-2xl`, `rounded-3xl`).
   - System-Emojis (`🟢`, `🟡`, `🔴`, `⏱️`, `❄️`, `📊`, `🌟`, `👁`, `🔒`, `✏️`) mischen sich mit Lucide-Vektor-Icons; in `BeobachtungsGrid` stehen zudem die 5 Bewertungs-Smileys direkt als Emojis auf Buttons.

---

## Leitfragen für Ihren Redesign-Vorschlag

Falls Sie jetzt Ihren Wunsch-Aufbau skizzieren möchten, helfen diese 5 Punkte als Checkliste:
1. **Navigation:** Soll die Klassenauswahl über alle Tabs einheitlich sein (und wo soll sie sitzen), und brauchen wir weiterhin einen separaten `Einstufung`-Toggle neben der Hauptnavigation?
2. **Schulalltag-Zeile:** Welche Informationen müssen in jeder Schülerzeile *sofort sichtbar* sein (z. B. `0`-Zähler ausblenden? Rang nur als dezenter Punkt/Badge statt vollfarbigem Namen? Welche der 5 Aktionen direkt vs. im Menü/Popover)?
3. **Einstufung (`BeobachtungsGrid`):** Sollen Schnellbewertung, Kommentar und der 18-Kriterien-Bogen so gestapelt bleiben oder stärker verdichtet / aufgeteilt werden?
4. **Visueller Stil:** Eher ruhiger/reduzierter (weniger Kasten-in-Kasten, weniger Vollfarben, reine Lucide-Icons statt Emojis in Statistik/Headern), und welche Akzente sind für den Schulalltag unverzichtbar?
5. **Tablet vs. Desktop:** Welcher Workflow wird in der Praxis am häufigsten genutzt (z. B. iPad im Klassenzimmer im `Schulalltag` vs. Desktop bei der `Einstufung`)?
