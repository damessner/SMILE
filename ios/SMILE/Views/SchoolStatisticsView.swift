import SwiftUI

struct SchoolStatisticsView: View {
    @EnvironmentObject var api: APIClient
    let user: User

    static let pupilPageSize = 100

    // Default when clicking on "Schulstatistik" is ALWAYS "all" (Alle Klassen) for everyone
    @State private var selectedClassId: String = "all"
    @State private var stats: StatisticsResponse?
    @State private var isLoading = false
    @State private var errorMessage: String?

    @State private var searchQuery = ""
    @State private var pupilFilter: PupilFilter = .all
    @State private var selectedPreset: StatsDatePreset = .all
    @State private var customStartDate: Date = Calendar.current.date(byAdding: .day, value: -29, to: Date()) ?? Date()
    @State private var customEndDate: Date = Date()
    @State private var visiblePupilCount: Int = SchoolStatisticsView.pupilPageSize

    @State private var activeIncidentDrilldown: IncidentDrilldownRequest?
    @State private var selectedPupilForProfile: PupilCardStat?

    enum StatsDatePreset: String, CaseIterable {
        case all = "Gesamt"
        case thisWeek = "Diese Woche"
        case last30Days = "Letzte 30 Tage"
        case schoolYear = "Schuljahr"
        case custom = "Benutzerdefiniert"
    }

    enum PupilFilter: String, CaseIterable {
        case all = "Alle"
        case hasCards = "Mit Einträgen"
        case green = "Grün"
        case yellow = "Gelb"
        case red = "Rot"
        case timeout = "Time-Out"
        case cooldown = "Cool-Down"
    }

    struct IncidentDrilldownRequest: Identifiable, Equatable {
        let id = UUID()
        let title: String
        let subtitle: String
        let classId: String
        let cardType: String?
        let startDate: String?
        let endDate: String?
    }

    static func filterPupils(
        _ list: [PupilCardStat],
        searchQuery: String,
        filter: PupilFilter
    ) -> [PupilCardStat] {
        list.filter { p in
            let matchesSearch = searchQuery.isEmpty
                || p.fullName.localizedCaseInsensitiveContains(searchQuery)
                || p.className.localizedCaseInsensitiveContains(searchQuery)
            guard matchesSearch else { return false }

            switch filter {
            case .all: return true
            case .hasCards: return p.total > 0
            case .green: return p.green > 0
            case .yellow: return p.yellow > 0
            case .red: return p.red > 0
            case .timeout: return p.timeout > 0
            case .cooldown: return p.cooldown > 0
            }
        }
    }

    private var filteredPupils: [PupilCardStat] {
        Self.filterPupils(stats?.pupilCardStats ?? [], searchQuery: searchQuery, filter: pupilFilter)
    }

    private var visiblePupils: [PupilCardStat] {
        Array(filteredPupils.prefix(visiblePupilCount))
    }

    private var remainingPupilsCount: Int {
        max(0, filteredPupils.count - visiblePupils.count)
    }

    private var effectiveDateRange: (start: String?, end: String?) {
        let cal = Calendar.current
        let today = Date()
        switch selectedPreset {
        case .all:
            return (nil, nil)
        case .thisWeek:
            let weekday = cal.component(.weekday, from: today)
            // ISO Monday offset: Sunday=1 -> 6, Monday=2 -> 0, ..., Saturday=7 -> 5
            let daysSinceMonday = (weekday + 5) % 7
            let monday = cal.date(byAdding: .day, value: -daysSinceMonday, to: today) ?? today
            return (formatDateKey(monday), formatDateKey(today))
        case .last30Days:
            let start = cal.date(byAdding: .day, value: -29, to: today) ?? today
            return (formatDateKey(start), formatDateKey(today))
        case .schoolYear:
            let comps = cal.dateComponents([.year, .month], from: today)
            let year = comps.year ?? 2026
            let month = comps.month ?? 9
            let startYear = month >= 9 ? year : year - 1
            var startComps = DateComponents()
            startComps.year = startYear
            startComps.month = 9
            startComps.day = 1
            let start = cal.date(from: startComps) ?? today
            return (formatDateKey(start), formatDateKey(today))
        case .custom:
            let start = min(customStartDate, customEndDate)
            let end = max(customStartDate, customEndDate)
            return (formatDateKey(start), formatDateKey(end))
        }
    }

    private var activeDateRangeLabel: String {
        let range = effectiveDateRange
        guard selectedPreset != .all, let start = range.start, let end = range.end else {
            return StatsDatePreset.all.rawValue
        }
        return "\(start) bis \(end)"
    }

    private var statsTaskKey: String {
        let range = effectiveDateRange
        return "\(selectedClassId)|\(range.start ?? "")|\(range.end ?? "")"
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                // Class Filter Bar (Default: Alle Klassen)
                filterBar

                // Date-Range Preset Chips & Custom Picker
                dateRangeFilterSection

                if let error = errorMessage, stats != nil {
                    errorBanner(message: error)
                }

                if isLoading && stats == nil {
                    ProgressView("Statistik wird geladen…")
                        .padding(.top, 40)
                } else if stats == nil, let error = errorMessage {
                    errorStateCard(message: error)
                } else if let totals = stats?.cardsSummary?.totals {
                    // 1. Factual KPI Grid
                    kpiGrid(totals: totals)

                    // 2. Colorful Distribution Bar with Details
                    distributionCard(totals: totals)

                    // 3. Temporal Distribution (Wochentage & Stunden)
                    if let summary = stats?.cardsSummary {
                        temporalDistributionSection(summary: summary)
                    }

                    // 4. Class Overview with Color Strips
                    if let classes = stats?.classBreakdown, !classes.isEmpty {
                        classBreakdownSection(classes: classes)
                    }

                    // 5. Pupil Table with Individual Color Strips
                    pupilStatsSection
                }
            }
            .padding()
        }
        .background(Color(red: 0.03, green: 0.04, blue: 0.07))
        .navigationTitle("Schulstatistik")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $searchQuery, prompt: "Schüler*in oder Klasse suchen…")
        .refreshable {
            await loadStatistics()
        }
        .task(id: statsTaskKey) {
            await loadStatistics()
        }
        .onChange(of: pupilFilter) { _, _ in
            visiblePupilCount = Self.pupilPageSize
        }
        .onChange(of: searchQuery) { _, _ in
            visiblePupilCount = Self.pupilPageSize
        }
        .onChange(of: statsTaskKey) { _, _ in
            visiblePupilCount = Self.pupilPageSize
        }
        .sheet(item: $activeIncidentDrilldown) { request in
            StatisticsIncidentDrilldownSheet(request: request)
                .environmentObject(api)
        }
        .sheet(item: $selectedPupilForProfile) { pupil in
            StatisticsPupilProfileSheet(pupil: pupil)
                .environmentObject(api)
        }
    }

    // MARK: - Subviews

    private func errorBanner(message: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(.red)
            Text(message)
                .font(.caption)
                .foregroundStyle(.red)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Erneut laden") {
                Task { await loadStatistics() }
            }
            .font(.caption.weight(.bold))
            .buttonStyle(.bordered)
            .tint(.red)
        }
        .padding(12)
        .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(Color.red.opacity(0.3), lineWidth: 1)
        )
    }

    private func errorStateCard(message: String) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.title2)
                .foregroundStyle(.red)
            Text("Statistik konnte nicht geladen werden")
                .font(.headline.weight(.bold))
                .multilineTextAlignment(.center)
            Text(message)
                .font(.caption)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button {
                Task { await loadStatistics() }
            } label: {
                Label("Erneut laden", systemImage: "arrow.clockwise")
                    .font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.borderedProminent)
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(24)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
        .overlay(
            RoundedRectangle(cornerRadius: 18)
                .stroke(Color.red.opacity(0.25), lineWidth: 1)
        )
    }

    private var filterBar: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("Karten- & Vorfallsstatistik")
                    .font(.headline.weight(.bold))
                Text("Rein faktenbasierte Übersicht nach Farben, Zeiten und Klassen")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Spacer()

            Menu {
                Button {
                    selectedClassId = "all"
                } label: {
                    HStack {
                        Text("Alle Klassen (Schulweit)")
                        if selectedClassId == "all" { Image(systemName: "checkmark") }
                    }
                }

                Divider()

                ForEach(stats?.classes ?? []) { cls in
                    Button {
                        selectedClassId = String(cls.id)
                    } label: {
                        HStack {
                            Text("Klasse \(cls.name)")
                            if selectedClassId == String(cls.id) { Image(systemName: "checkmark") }
                        }
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "line.3.horizontal.decrease.circle.fill")
                    Text(selectedClassLabel)
                        .fontWeight(.bold)
                    Image(systemName: "chevron.down")
                        .font(.caption2)
                }
                .font(.caption)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color.blue.opacity(0.22), in: Capsule())
                .foregroundStyle(.white)
            }
        }
    }

    private var dateRangeFilterSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(StatsDatePreset.allCases, id: \.self) { preset in
                        let selected = selectedPreset == preset
                        Button {
                            Haptics.impact(.light)
                            selectedPreset = preset
                        } label: {
                            Text(preset.rawValue)
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(
                                    selected ? Color.blue.opacity(0.28) : Color.white.opacity(0.06),
                                    in: Capsule()
                                )
                                .overlay(
                                    Capsule()
                                        .stroke(selected ? Color.blue : Color.white.opacity(0.10), lineWidth: 1)
                                )
                                .foregroundStyle(selected ? .white : .secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if selectedPreset == .custom {
                VStack(spacing: 10) {
                    HStack(spacing: 12) {
                        DatePicker(
                            "Von",
                            selection: $customStartDate,
                            in: ...customEndDate,
                            displayedComponents: .date
                        )
                        .datePickerStyle(.compact)
                        .font(.caption.weight(.semibold))

                        DatePicker(
                            "Bis",
                            selection: $customEndDate,
                            in: customStartDate...Date(),
                            displayedComponents: .date
                        )
                        .datePickerStyle(.compact)
                        .font(.caption.weight(.semibold))
                    }

                    HStack {
                        let range = effectiveDateRange
                        Text("Zeitraum: \(range.start ?? "–") bis \(range.end ?? "–")")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button("Zurücksetzen") {
                            selectedPreset = .all
                        }
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.blue)
                    }
                }
                .padding(12)
                .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 14))
                .overlay(
                    RoundedRectangle(cornerRadius: 14)
                        .stroke(Color.white.opacity(0.08), lineWidth: 1)
                )
            }
        }
    }

    private func formatDateKey(_ date: Date) -> String {
        let fmt = DateFormatter()
        fmt.calendar = Calendar(identifier: .gregorian)
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.dateFormat = "yyyy-MM-dd"
        return fmt.string(from: date)
    }

    private var selectedClassLabel: String {
        if selectedClassId == "all" {
            return "Alle Klassen (Schulweit)"
        }
        if let found = stats?.classes.first(where: { String($0.id) == selectedClassId }) {
            return "Klasse \(found.name)"
        }
        return "Alle Klassen"
    }

    private func openKpiDrilldown(title: String, cardType: String?) {
        Haptics.impact(.light)
        let range = effectiveDateRange
        activeIncidentDrilldown = IncidentDrilldownRequest(
            title: title,
            subtitle: "\(selectedClassLabel) · \(activeDateRangeLabel)",
            classId: selectedClassId,
            cardType: cardType,
            startDate: range.start,
            endDate: range.end
        )
    }

    private func kpiGrid(totals: CardsSummaryTotals) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 135), spacing: 10)], spacing: 10) {
            kpiCard(title: "Gesamt", count: totals.total, color: .white, icon: "number.circle.fill") {
                openKpiDrilldown(title: "Alle Einträge", cardType: nil)
            }
            kpiCard(title: "Grün", count: totals.green, color: .green, icon: "circle.fill") {
                openKpiDrilldown(title: "Grüne Karten", cardType: "green")
            }
            kpiCard(title: "Gelb", count: totals.yellow, color: .yellow, icon: "circle.fill") {
                openKpiDrilldown(title: "Gelbe Karten", cardType: "yellow")
            }
            kpiCard(title: "Rot", count: totals.red, color: .red, icon: "circle.fill") {
                openKpiDrilldown(title: "Rote Karten", cardType: "red")
            }
            kpiCard(title: "Time-Out", count: totals.timeout, color: .orange, icon: "clock.fill") {
                openKpiDrilldown(title: "Time-Out", cardType: "timeout")
            }
            kpiCard(title: "Cool-Down", count: totals.cooldown, color: .cyan, icon: "snowflake") {
                openKpiDrilldown(title: "Cool-Down", cardType: "cooldown")
            }
        }
    }

    private func kpiCard(
        title: String,
        count: Int,
        color: Color,
        icon: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Image(systemName: icon)
                        .font(.caption)
                        .foregroundStyle(color)
                    Text(title)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary.opacity(0.65))
                }
                Text("\(count)")
                    .font(.title2.weight(.heavy))
                    .foregroundStyle(color)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 16))
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(color.opacity(0.2), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }

    private func distributionCard(totals: CardsSummaryTotals) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Farbverteilung der Einträge")
                    .font(.subheadline.weight(.bold))
                Spacer()
                Text("\(totals.total) Einträge")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            ColorDistributionBar(
                green: totals.green,
                yellow: totals.yellow,
                red: totals.red,
                timeout: totals.timeout,
                cooldown: totals.cooldown,
                height: 22
            )

            // Wrapping Percentage Breakdown Legend (fits cleanly on 375pt phones)
            let sum = max(1, totals.total)
            StatisticsFlowLayout(spacing: 12, lineSpacing: 6) {
                legendDot(label: "Grün", count: totals.green, pct: Int(round(Double(totals.green) / Double(sum) * 100)), color: .green)
                legendDot(label: "Gelb", count: totals.yellow, pct: Int(round(Double(totals.yellow) / Double(sum) * 100)), color: .yellow)
                legendDot(label: "Rot", count: totals.red, pct: Int(round(Double(totals.red) / Double(sum) * 100)), color: .red)
                legendDot(label: "Time-Out", count: totals.timeout, pct: Int(round(Double(totals.timeout) / Double(sum) * 100)), color: .orange)
                legendDot(label: "Cool-Down", count: totals.cooldown, pct: Int(round(Double(totals.cooldown) / Double(sum) * 100)), color: .cyan)
            }
            .font(.caption2)
        }
        .padding(16)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
    }

    private func legendDot(label: String, count: Int, pct: Int, color: Color) -> some View {
        HStack(spacing: 4) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text("\(label): \(count) (\(pct)%)")
                .foregroundStyle(.secondary)
        }
    }

    private func temporalDistributionSection(summary: CardsSummary) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: 14) {
                dayDistributionCard(days: summary.incidentsByDayOfWeek)
                periodDistributionCard(periods: summary.incidentsByPeriod)
            }
            VStack(spacing: 14) {
                dayDistributionCard(days: summary.incidentsByDayOfWeek)
                periodDistributionCard(periods: summary.incidentsByPeriod)
            }
        }
    }

    private func dayDistributionCard(days: [IncidentByDayOfWeek]) -> some View {
        let maxCount = max(1, days.map(\.count).max() ?? 1)
        return VStack(alignment: .leading, spacing: 10) {
            Text("Vorfälle nach Wochentag")
                .font(.subheadline.weight(.bold))

            ForEach(days) { item in
                HStack(spacing: 10) {
                    Text(item.dayName)
                        .font(.caption.weight(.medium))
                        .frame(width: 80, alignment: .leading)

                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(Color.white.opacity(0.06))
                            Capsule()
                                .fill(Color.orange)
                                .frame(width: geo.size.width * CGFloat(item.count) / CGFloat(maxCount))
                        }
                    }
                    .frame(height: 10)

                    Text("\(item.count)")
                        .font(.caption.weight(.bold))
                        .frame(width: 28, alignment: .trailing)
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
    }

    private func periodDistributionCard(periods: [IncidentByPeriod]) -> some View {
        let maxCount = max(1, periods.map(\.count).max() ?? 1)
        return VStack(alignment: .leading, spacing: 10) {
            Text("Vorfälle nach Unterrichtsstunde")
                .font(.subheadline.weight(.bold))

            ForEach(periods) { item in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(item.label)
                            .font(.caption.weight(.medium))
                        Text(item.time)
                            .font(.system(size: 9))
                            .foregroundStyle(.secondary)
                    }
                    .frame(width: 85, alignment: .leading)

                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(Color.white.opacity(0.06))
                            Capsule()
                                .fill(Color.red.opacity(0.85))
                                .frame(width: geo.size.width * CGFloat(item.count) / CGFloat(maxCount))
                        }
                    }
                    .frame(height: 10)

                    Text("\(item.count)")
                        .font(.caption.weight(.bold))
                        .frame(width: 28, alignment: .trailing)
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
    }

    private func classBreakdownSection(classes: [ClassBreakdownItem]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Klassenübersicht")
                .font(.subheadline.weight(.bold))

            ForEach(classes) { cls in
                Button {
                    Haptics.impact(.light)
                    let range = effectiveDateRange
                    activeIncidentDrilldown = IncidentDrilldownRequest(
                        title: "Klasse \(cls.className)",
                        subtitle: activeDateRangeLabel,
                        classId: String(cls.classId),
                        cardType: nil,
                        startDate: range.start,
                        endDate: range.end
                    )
                } label: {
                    VStack(spacing: 8) {
                        HStack {
                            Text("Klasse \(cls.className)")
                                .font(.subheadline.weight(.bold))
                            Text("(\(cls.pupilCount) Schüler*innen)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Spacer()
                            HStack(spacing: 6) {
                                statBadge(count: cls.green, color: .green)
                                statBadge(count: cls.yellow, color: .yellow)
                                statBadge(count: cls.red, color: .red)
                                statBadge(count: cls.timeout, color: .orange)
                                statBadge(count: cls.cooldown, color: .cyan)
                                Image(systemName: "chevron.right")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(.secondary.opacity(0.65))
                            }
                        }

                        ColorDistributionBar(
                            green: cls.green,
                            yellow: cls.yellow,
                            red: cls.red,
                            timeout: cls.timeout,
                            cooldown: cls.cooldown,
                            height: 8
                        )
                    }
                    .padding(12)
                    .background(Color.white.opacity(0.03), in: RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(16)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
    }

    private var pupilStatsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("Schülerübersicht (\(filteredPupils.count))")
                    .font(.subheadline.weight(.bold))
                Spacer()
                if !filteredPupils.isEmpty {
                    Text("\(visiblePupils.count) von \(filteredPupils.count) angezeigt")
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(.secondary)
                }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(PupilFilter.allCases, id: \.self) { filter in
                        Button {
                            Haptics.impact(.light)
                            pupilFilter = filter
                        } label: {
                            Text(filter.rawValue)
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(
                                    pupilFilter == filter ? Color.blue : Color.white.opacity(0.06),
                                    in: Capsule()
                                )
                                .foregroundStyle(.white)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if filteredPupils.isEmpty {
                Text("Keine Schüler*innen für diesen Filter.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.vertical, 8)
            } else {
                LazyVStack(spacing: 0) {
                    ForEach(visiblePupils) { pupil in
                        Button {
                            Haptics.impact(.light)
                            selectedPupilForProfile = pupil
                        } label: {
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 6) {
                                    HStack(spacing: 4) {
                                        Text(pupil.fullName)
                                            .font(.subheadline.weight(.semibold))
                                            .lineLimit(1)
                                        Text("· Klasse \(pupil.className)")
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                    }

                                    ColorDistributionBar(
                                        green: pupil.green,
                                        yellow: pupil.yellow,
                                        red: pupil.red,
                                        timeout: pupil.timeout,
                                        cooldown: pupil.cooldown,
                                        height: 7
                                    )

                                    HStack(spacing: 6) {
                                        statBadge(count: pupil.green, color: .green)
                                        statBadge(count: pupil.yellow, color: .yellow)
                                        statBadge(count: pupil.red, color: .red)
                                        statBadge(count: pupil.timeout, color: .orange)
                                        statBadge(count: pupil.cooldown, color: .cyan)
                                    }
                                }

                                Image(systemName: "chevron.right")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary.opacity(0.7))
                            }
                            .padding(.vertical, 10)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Divider()
                    }
                }

                if remainingPupilsCount > 0 {
                    Button {
                        Haptics.impact(.light)
                        visiblePupilCount += Self.pupilPageSize
                    } label: {
                        Text("Mehr laden (\(remainingPupilsCount) weitere)")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(Color.white.opacity(0.05), in: RoundedRectangle(cornerRadius: 12))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .stroke(Color.white.opacity(0.16), lineWidth: 1)
                            )
                            .foregroundStyle(.white)
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 4)
                }
            }
        }
        .padding(16)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
    }

    private func statBadge(count: Int, color: Color) -> some View {
        Text("\(count)")
            .font(.caption2.weight(.bold))
            .frame(minWidth: 22)
            .padding(.vertical, 2)
            .background(count > 0 ? color.opacity(0.2) : Color.white.opacity(0.03), in: RoundedRectangle(cornerRadius: 5))
            .foregroundStyle(count > 0 ? color : .secondary.opacity(0.4))
    }

    private func loadStatistics() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        do {
            let range = effectiveDateRange
            stats = try await api.getStatistics(
                classId: selectedClassId,
                startDate: range.start,
                endDate: range.end
            )
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

/// Wrapping horizontal flow layout for compact legends and badges on narrow viewports.
struct StatisticsFlowLayout: Layout {
    var spacing: CGFloat = 10
    var lineSpacing: CGFloat = 6

    func sizeThatFits(
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var currentX: CGFloat = 0
        var currentY: CGFloat = 0
        var lineHeight: CGFloat = 0
        var usedWidth: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if currentX > 0 && currentX + size.width > maxWidth {
                currentX = 0
                currentY += lineHeight + lineSpacing
                lineHeight = 0
            }
            usedWidth = max(usedWidth, currentX + size.width)
            currentX += size.width + spacing
            lineHeight = max(lineHeight, size.height)
        }

        return CGSize(width: min(maxWidth, usedWidth), height: currentY + lineHeight)
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) {
        var currentX = bounds.minX
        var currentY = bounds.minY
        var lineHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if currentX > bounds.minX && currentX + size.width > bounds.maxX {
                currentX = bounds.minX
                currentY += lineHeight + lineSpacing
                lineHeight = 0
            }
            subview.place(
                at: CGPoint(x: currentX, y: currentY),
                proposal: ProposedViewSize(width: size.width, height: size.height)
            )
            currentX += size.width + spacing
            lineHeight = max(lineHeight, size.height)
        }
    }
}

/// Read-only incident drill-down sheet backed by `GET /api/statistics/incidents`.
private struct StatisticsIncidentDrilldownSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let request: SchoolStatisticsView.IncidentDrilldownRequest

    @State private var items: [StatisticsIncidentItem] = []
    @State private var total = 0
    @State private var hasMore = false
    @State private var isLoading = true
    @State private var isLoadingMore = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView("Einträge werden geladen…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let error = errorMessage, items.isEmpty {
                    VStack(spacing: 12) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.title2)
                            .foregroundStyle(.red)
                        Text(error)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        Button("Erneut laden") {
                            Task { await loadInitial() }
                        }
                        .buttonStyle(.borderedProminent)
                    }
                    .padding(24)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if items.isEmpty {
                    ContentUnavailableView(
                        "Keine Einträge",
                        systemImage: "tray",
                        description: Text("Im gewählten Zeitraum liegen keine passenden Einträge vor.")
                    )
                } else {
                    List {
                        Section {
                            Text("\(request.subtitle) · \(total) Einträge")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }

                        Section {
                            ForEach(items, id: \.stableKey) { item in
                                incidentRow(item)
                            }
                        }

                        if let error = errorMessage {
                            Section {
                                HStack {
                                    Text(error)
                                        .font(.caption)
                                        .foregroundStyle(.red)
                                    Spacer()
                                    Button("Erneut") {
                                        Task { await loadMore() }
                                    }
                                    .font(.caption.weight(.bold))
                                }
                            }
                        }

                        if hasMore {
                            Section {
                                Button {
                                    Task { await loadMore() }
                                } label: {
                                    HStack {
                                        Spacer()
                                        if isLoadingMore {
                                            ProgressView()
                                        } else {
                                            Text("Mehr laden (\(max(0, total - items.count)) weitere)")
                                                .font(.subheadline.weight(.semibold))
                                        }
                                        Spacer()
                                    }
                                }
                                .disabled(isLoadingMore)
                            }
                        }
                    }
                }
            }
            .navigationTitle(request.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
            }
            .task(id: request.id) {
                await loadInitial()
            }
        }
    }

    private func incidentRow(_ item: StatisticsIncidentItem) -> some View {
        let accent = incidentColor(item.type)
        return VStack(alignment: .leading, spacing: 5) {
            HStack {
                HStack(spacing: 6) {
                    Circle()
                        .fill(accent)
                        .frame(width: 8, height: 8)
                    Text(incidentLabel(item.type))
                        .font(.caption.weight(.bold))
                        .foregroundStyle(accent)
                }
                Spacer()
                Text(formatStatsISO(item.timestamp))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            Text("\(item.pupilName) · Klasse \(item.className)")
                .font(.subheadline.weight(.semibold))

            if let tagLabel = item.tagLabel, !tagLabel.isEmpty {
                Text(tagLabel)
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .background(accent.opacity(0.16), in: Capsule())
                    .foregroundStyle(accent)
            }

            if let stageTitle = item.stageTitle, !stageTitle.isEmpty {
                Text(stageTitle)
                    .font(.caption.weight(.medium))
            }

            if let note = item.note?.trimmingCharacters(in: .whitespacesAndNewlines),
               !note.isEmpty,
               note != item.tagLabel {
                Text(note)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            let metaParts = [
                item.teacherShort?.isEmpty == false ? item.teacherShort : nil,
                item.period.map { "\($0). Std." },
            ].compactMap { $0 }
            if !metaParts.isEmpty {
                Text(metaParts.joined(separator: " · "))
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
            }
        }
        .padding(.vertical, 4)
    }

    private func loadInitial() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            let page = try await api.getStatisticsIncidents(
                classId: request.classId,
                startDate: request.startDate,
                endDate: request.endDate,
                cardType: request.cardType,
                limit: 50,
                offset: 0
            )
            items = page.items
            total = page.total
            hasMore = page.hasMore
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadMore() async {
        guard !isLoadingMore, hasMore else { return }
        isLoadingMore = true
        errorMessage = nil
        defer { isLoadingMore = false }
        do {
            let page = try await api.getStatisticsIncidents(
                classId: request.classId,
                startDate: request.startDate,
                endDate: request.endDate,
                cardType: request.cardType,
                limit: 50,
                offset: items.count
            )
            let existingKeys = Set(items.map(\.stableKey))
            items.append(contentsOf: page.items.filter { !existingKeys.contains($0.stableKey) })
            total = page.total
            hasMore = page.hasMore
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func incidentColor(_ type: String) -> Color {
        switch type {
        case "green": return .green
        case "yellow": return .yellow
        case "red": return .red
        case "timeout": return .orange
        case "cooldown": return .cyan
        default: return .blue
        }
    }

    private func incidentLabel(_ type: String) -> String {
        switch type {
        case "green": return "Grüne Karte"
        case "yellow": return "Gelbe Karte"
        case "red": return "Rote Karte"
        case "timeout": return "Time-Out"
        case "cooldown": return "Cool-Down"
        case "stage_action": return "Maßnahme"
        default: return type
        }
    }
}

/// Strictly read-only pupil detail sheet opened from `Schülerübersicht`.
private struct StatisticsPupilProfileSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let pupil: PupilCardStat

    @State private var profile: PupilBehaviorProfile?
    @State private var isLoading = true
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            List {
                Section("Einträge im gewählten Zeitraum (\(pupil.total))") {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Klasse \(pupil.className)")
                            .font(.caption)
                            .foregroundStyle(.secondary)

                        ColorDistributionBar(
                            green: pupil.green,
                            yellow: pupil.yellow,
                            red: pupil.red,
                            timeout: pupil.timeout,
                            cooldown: pupil.cooldown,
                            height: 10
                        )

                        let sum = max(1, pupil.total)
                        StatisticsFlowLayout(spacing: 10, lineSpacing: 6) {
                            profileDot("Grün", count: pupil.green, pct: pupil.total > 0 ? Int(round(Double(pupil.green) / Double(sum) * 100)) : 0, color: .green)
                            profileDot("Gelb", count: pupil.yellow, pct: pupil.total > 0 ? Int(round(Double(pupil.yellow) / Double(sum) * 100)) : 0, color: .yellow)
                            profileDot("Rot", count: pupil.red, pct: pupil.total > 0 ? Int(round(Double(pupil.red) / Double(sum) * 100)) : 0, color: .red)
                            profileDot("Time-Out", count: pupil.timeout, pct: pupil.total > 0 ? Int(round(Double(pupil.timeout) / Double(sum) * 100)) : 0, color: .orange)
                            profileDot("Cool-Down", count: pupil.cooldown, pct: pupil.total > 0 ? Int(round(Double(pupil.cooldown) / Double(sum) * 100)) : 0, color: .cyan)
                        }
                        .font(.caption2)
                    }
                    .padding(.vertical, 4)
                }

                if isLoading {
                    Section("Verhaltensprofil") {
                        HStack {
                            Spacer()
                            ProgressView("Profil wird geladen…")
                            Spacer()
                        }
                        .padding(.vertical, 12)
                    }
                } else if let error = errorMessage {
                    Section("Verhaltensprofil") {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(error)
                                .font(.caption)
                                .foregroundStyle(.red)
                            Button("Erneut laden") {
                                Task { await loadProfile() }
                            }
                            .font(.caption.weight(.bold))
                        }
                        .padding(.vertical, 4)
                    }
                } else if let profile {
                    Section("Verhaltensstufe & Gesamtzähler") {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("Stufe \(profile.calculation.currentStage): \(profile.calculation.stageInfo.title)")
                                    .font(.subheadline.weight(.bold))
                                Spacer()
                                Text(profile.pupil.currentRank)
                                    .font(.caption2.weight(.bold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(Color.blue.opacity(0.2), in: Capsule())
                                    .foregroundStyle(.blue)
                            }
                            Text("Verhaltensnote: \(profile.calculation.behaviorGrade)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            if !profile.calculation.stageInfo.description.isEmpty {
                                Text(profile.calculation.stageInfo.description)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            HStack(spacing: 8) {
                                profileCountBadge("Grün", count: profile.calculation.stats.greenCount, color: .green)
                                profileCountBadge("Gelb", count: profile.calculation.stats.yellowCount, color: .yellow)
                                profileCountBadge("Rot", count: profile.calculation.stats.redCount, color: .red)
                                profileCountBadge("Time-Out", count: profile.calculation.stats.timeoutCount, color: .orange)
                            }
                            .padding(.top, 2)
                        }
                        .padding(.vertical, 4)
                    }

                    let actions = profile.actions ?? []
                    Section("Pädagogische Maßnahmen (\(actions.count))") {
                        if actions.isEmpty {
                            Text("Noch keine pädagogischen Maßnahmen dokumentiert.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        } else {
                            ForEach(actions) { action in
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack {
                                        Text("Stufe \(action.stage_level): \(action.stage_title)")
                                            .font(.caption.weight(.bold))
                                        Spacer()
                                        Text(action.teacher_short ?? "")
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                    if let notes = action.notes, !notes.isEmpty {
                                        Text(notes)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    if let date = action.action_date ?? action.created_at {
                                        Text(formatStatsISO(date))
                                            .font(.caption2)
                                            .foregroundStyle(.tertiary)
                                    }
                                }
                                .padding(.vertical, 2)
                            }
                        }
                    }
                }
            }
            .navigationTitle(pupil.fullName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
            }
            .task(id: pupil.id) {
                await loadProfile()
            }
        }
    }

    private func loadProfile() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            profile = try await api.getPupilBehaviorProfile(pupilId: pupil.id)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func profileDot(_ label: String, count: Int, pct: Int, color: Color) -> some View {
        HStack(spacing: 4) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text("\(label): \(count) (\(pct)%)")
                .foregroundStyle(.secondary)
        }
    }

    private func profileCountBadge(_ label: String, count: Int, color: Color) -> some View {
        Text("\(label): \(count)")
            .font(.caption2.weight(.bold))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(color.opacity(0.18), in: RoundedRectangle(cornerRadius: 6))
            .foregroundStyle(color)
    }
}

private func formatStatsISO(_ iso: String) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = formatter.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) {
        let out = DateFormatter()
        out.locale = Locale(identifier: "de_AT")
        out.dateStyle = .short
        out.timeStyle = .short
        return out.string(from: date)
    }
    return String(iso.prefix(16))
}

/// Interactive proportional color bar showing Grün, Gelb, Rot, Time-Out, Cool-Down.
struct ColorDistributionBar: View {
    let green: Int
    let yellow: Int
    let red: Int
    let timeout: Int
    let cooldown: Int
    let height: CGFloat

    private var total: Int {
        green + yellow + red + timeout + cooldown
    }

    var body: some View {
        GeometryReader { geo in
            if total == 0 {
                Capsule()
                    .fill(Color.white.opacity(0.06))
            } else {
                HStack(spacing: 1) {
                    if green > 0 {
                        Rectangle()
                            .fill(Color.green)
                            .frame(width: max(4, geo.size.width * CGFloat(green) / CGFloat(total)))
                    }
                    if yellow > 0 {
                        Rectangle()
                            .fill(Color.yellow)
                            .frame(width: max(4, geo.size.width * CGFloat(yellow) / CGFloat(total)))
                    }
                    if red > 0 {
                        Rectangle()
                            .fill(Color.red)
                            .frame(width: max(4, geo.size.width * CGFloat(red) / CGFloat(total)))
                    }
                    if timeout > 0 {
                        Rectangle()
                            .fill(Color.orange)
                            .frame(width: max(4, geo.size.width * CGFloat(timeout) / CGFloat(total)))
                    }
                    if cooldown > 0 {
                        Rectangle()
                            .fill(Color.cyan)
                            .frame(width: max(4, geo.size.width * CGFloat(cooldown) / CGFloat(total)))
                    }
                }
                .clipShape(Capsule())
            }
        }
        .frame(height: height)
    }
}
