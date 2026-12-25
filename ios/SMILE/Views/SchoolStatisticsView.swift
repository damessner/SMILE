import SwiftUI

struct SchoolStatisticsView: View {
    @EnvironmentObject var api: APIClient
    let user: User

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
    }

    private var filteredPupils: [PupilCardStat] {
        let list = stats?.pupilCardStats ?? []
        return list.filter { p in
            let matchesSearch = searchQuery.isEmpty
                || p.fullName.localizedCaseInsensitiveContains(searchQuery)
                || p.className.localizedCaseInsensitiveContains(searchQuery)
            guard matchesSearch else { return false }

            switch pupilFilter {
            case .all: return true
            case .hasCards: return p.total > 0
            case .green: return p.green > 0
            case .yellow: return p.yellow > 0
            case .red: return p.red > 0
            case .timeout: return p.timeout > 0
            }
        }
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

                if let error = errorMessage {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.red)
                        .padding()
                }

                if isLoading && stats == nil {
                    ProgressView("Statistik wird geladen…")
                        .padding(.top, 40)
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
        .background(SmileColors.background)
        .navigationTitle("Schulstatistik")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $searchQuery, prompt: "Schüler*in oder Klasse suchen…")
        .refreshable {
            await loadStatistics()
        }
        .task(id: statsTaskKey) {
            await loadStatistics()
        }
    }

    // MARK: - Subviews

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
                .background(SmileColors.blue.opacity(0.16), in: Capsule())
                .foregroundStyle(SmileColors.blue)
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
                                    selected ? SmileColors.blue.opacity(0.18) : SmileColors.overlaySubtle,
                                    in: Capsule()
                                )
                                .overlay(
                                    Capsule()
                                        .stroke(selected ? SmileColors.blue : SmileColors.hairline, lineWidth: 1)
                                )
                                .foregroundStyle(selected ? SmileColors.blue : SmileColors.textSecondary)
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
                .background(SmileColors.surfaceCard, in: RoundedRectangle(cornerRadius: 14))
                .overlay(
                    RoundedRectangle(cornerRadius: 14)
                        .stroke(SmileColors.hairline, lineWidth: 1)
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

    private func kpiGrid(totals: CardsSummaryTotals) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 135), spacing: 10)], spacing: 10) {
            kpiCard(title: "Gesamt", count: totals.total, color: SmileColors.textPrimary, icon: "number.circle.fill")
            kpiCard(title: "Grün", count: totals.green, color: SmileColors.green, icon: "circle.fill")
            kpiCard(title: "Gelb", count: totals.yellow, color: SmileColors.yellow, icon: "circle.fill")
            kpiCard(title: "Rot", count: totals.red, color: SmileColors.red, icon: "circle.fill")
            kpiCard(title: "Time-Out", count: totals.timeout, color: SmileColors.orange, icon: "clock.fill")
            kpiCard(title: "Cool-Down", count: totals.cooldown, color: SmileColors.cyan, icon: "snowflake")
        }
    }

    private func kpiCard(title: String, count: Int, color: Color, icon: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.caption)
                    .foregroundStyle(color)
                Text(title)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
            }
            Text("\(count)")
                .font(.title2.weight(.heavy))
                .foregroundStyle(color)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(SmileColors.surfaceCard, in: RoundedRectangle(cornerRadius: 16))
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(color.opacity(0.24), lineWidth: 1)
        )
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

            // Percentage Breakdown Legend
            let sum = max(1, totals.total)
            HStack(spacing: 12) {
                legendDot(label: "Grün", count: totals.green, pct: Int(round(Double(totals.green) / Double(sum) * 100)), color: SmileColors.green)
                legendDot(label: "Gelb", count: totals.yellow, pct: Int(round(Double(totals.yellow) / Double(sum) * 100)), color: SmileColors.yellow)
                legendDot(label: "Rot", count: totals.red, pct: Int(round(Double(totals.red) / Double(sum) * 100)), color: SmileColors.red)
                legendDot(label: "Time-Out", count: totals.timeout, pct: Int(round(Double(totals.timeout) / Double(sum) * 100)), color: SmileColors.orange)
                legendDot(label: "Cool-Down", count: totals.cooldown, pct: Int(round(Double(totals.cooldown) / Double(sum) * 100)), color: SmileColors.cyan)
            }
            .font(.caption2)
        }
        .padding(16)
        .background(SmileColors.surfaceCard, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(SmileColors.hairline, lineWidth: 1))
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
                                .fill(SmileColors.overlaySubtle)
                            Capsule()
                                .fill(SmileColors.orange)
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
        .background(SmileColors.surfaceCard, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(SmileColors.hairline, lineWidth: 1))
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
                                .fill(SmileColors.overlaySubtle)
                            Capsule()
                                .fill(SmileColors.red.opacity(0.85))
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
        .background(SmileColors.surfaceCard, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(SmileColors.hairline, lineWidth: 1))
    }

    private func classBreakdownSection(classes: [ClassBreakdownItem]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Klassenübersicht")
                .font(.subheadline.weight(.bold))

            ForEach(classes) { cls in
                VStack(spacing: 8) {
                    HStack {
                        Text("Klasse \(cls.className)")
                            .font(.subheadline.weight(.bold))
                        Text("(\(cls.pupilCount) Schüler*innen)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        HStack(spacing: 8) {
                            statBadge(count: cls.green, color: SmileColors.green)
                            statBadge(count: cls.yellow, color: SmileColors.yellow)
                            statBadge(count: cls.red, color: SmileColors.red)
                            statBadge(count: cls.timeout, color: SmileColors.orange)
                            statBadge(count: cls.cooldown, color: SmileColors.cyan)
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
                .background(SmileColors.surfaceSubtle, in: RoundedRectangle(cornerRadius: 12))
            }
        }
        .padding(16)
        .background(SmileColors.surfaceCard, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(SmileColors.hairline, lineWidth: 1))
    }

    private var pupilStatsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Schülerübersicht (\(filteredPupils.count))")
                    .font(.subheadline.weight(.bold))
                Spacer()
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(PupilFilter.allCases, id: \.self) { filter in
                        Button {
                            pupilFilter = filter
                        } label: {
                            Text(filter.rawValue)
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(
                                    pupilFilter == filter ? SmileColors.blue : SmileColors.overlaySubtle,
                                    in: Capsule()
                                )
                                .foregroundStyle(pupilFilter == filter ? Color.white : SmileColors.textPrimary)
                        }
                    }
                }
            }

            ForEach(filteredPupils.prefix(100)) { pupil in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(pupil.fullName)
                            .font(.subheadline.weight(.semibold))
                        Text("Klasse \(pupil.className)")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }

                    Spacer()

                    ColorDistributionBar(
                        green: pupil.green,
                        yellow: pupil.yellow,
                        red: pupil.red,
                        timeout: pupil.timeout,
                        cooldown: pupil.cooldown,
                        height: 8
                    )
                    .frame(width: 90)

                    HStack(spacing: 6) {
                        statBadge(count: pupil.green, color: SmileColors.green)
                        statBadge(count: pupil.yellow, color: SmileColors.yellow)
                        statBadge(count: pupil.red, color: SmileColors.red)
                        statBadge(count: pupil.timeout, color: SmileColors.orange)
                        statBadge(count: pupil.cooldown, color: SmileColors.cyan)
                    }
                }
                .padding(.vertical, 6)
                Divider()
            }
        }
        .padding(16)
        .background(SmileColors.surfaceCard, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(SmileColors.hairline, lineWidth: 1))
    }

    private func statBadge(count: Int, color: Color) -> some View {
        Text("\(count)")
            .font(.caption2.weight(.bold))
            .frame(minWidth: 22)
            .padding(.vertical, 2)
            .background(count > 0 ? color.opacity(0.18) : SmileColors.overlaySubtle, in: RoundedRectangle(cornerRadius: 5))
            .foregroundStyle(count > 0 ? color : SmileColors.textMuted)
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
                    .fill(SmileColors.overlaySubtle)
            } else {
                HStack(spacing: 1) {
                    if green > 0 {
                        Rectangle()
                            .fill(SmileColors.green)
                            .frame(width: max(4, geo.size.width * CGFloat(green) / CGFloat(total)))
                    }
                    if yellow > 0 {
                        Rectangle()
                            .fill(SmileColors.yellow)
                            .frame(width: max(4, geo.size.width * CGFloat(yellow) / CGFloat(total)))
                    }
                    if red > 0 {
                        Rectangle()
                            .fill(SmileColors.red)
                            .frame(width: max(4, geo.size.width * CGFloat(red) / CGFloat(total)))
                    }
                    if timeout > 0 {
                        Rectangle()
                            .fill(SmileColors.orange)
                            .frame(width: max(4, geo.size.width * CGFloat(timeout) / CGFloat(total)))
                    }
                    if cooldown > 0 {
                        Rectangle()
                            .fill(SmileColors.cyan)
                            .frame(width: max(4, geo.size.width * CGFloat(cooldown) / CGFloat(total)))
                    }
                }
                .clipShape(Capsule())
            }
        }
        .frame(height: height)
    }
}
