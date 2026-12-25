import SwiftUI
import UIKit

private struct StatisticsDrilldownFilter: Identifiable, Equatable {
    let title: String
    let contextChipLabel: String?
    let classIdOverride: String?
    let classNameOverride: String?
    let cardType: String?
    let tagId: String?
    let tagLabel: String?
    let weekday: Int?
    let period: Int?

    var id: String {
        "\(title)|\(classIdOverride ?? "")|\(cardType ?? "")|\(tagId ?? "")|\(weekday.map(String.init) ?? "")|\(period.map(String.init) ?? "")"
    }
}

private struct PupilProfileTarget: Identifiable, Equatable {
    var id: Int { pupilId }
    let pupilId: Int
    let fallbackName: String?
    let fallbackClassName: String?
}

private struct ShareFilePayload: Identifiable {
    let id = UUID()
    let url: URL
}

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

    @State private var activeDrilldown: StatisticsDrilldownFilter?
    @State private var selectedPupilTarget: PupilProfileTarget?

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

    private var activeDateLabel: String {
        if selectedPreset == .custom {
            let range = effectiveDateRange
            return "\(range.start ?? "–") – \(range.end ?? "–")"
        }
        return selectedPreset.rawValue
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

                    // 3. Top Behavior Tags
                    if let tags = stats?.tagBreakdown, !tags.isEmpty {
                        tagBreakdownSection(tags: tags)
                    }

                    // 4. Temporal Distribution (Wochentage & Stunden)
                    if let summary = stats?.cardsSummary {
                        temporalDistributionSection(summary: summary)
                    }

                    // 5. Class Overview with Color Strips
                    if let classes = stats?.classBreakdown, !classes.isEmpty {
                        classBreakdownSection(classes: classes)
                    }

                    // 6. Pupil Table with Individual Color Strips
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
            activeDrilldown = nil
            await loadStatistics()
        }
        .sheet(item: $activeDrilldown) { filter in
            let range = effectiveDateRange
            StatisticsDrilldownSheet(
                filter: filter,
                selectedClassId: selectedClassId,
                selectedClassLabel: selectedClassId == "all" ? nil : selectedClassLabel,
                startDate: range.start,
                endDate: range.end,
                datePresetLabel: activeDateLabel
            )
            .environmentObject(api)
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
        }
        .sheet(item: $selectedPupilTarget) { target in
            PupilBehaviorProfileSheet(target: target)
                .environmentObject(api)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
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

    private func kpiGrid(totals: CardsSummaryTotals) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 135), spacing: 10)], spacing: 10) {
            kpiCard(title: "Gesamt", cardType: nil, count: totals.total, color: .white, icon: "number.circle.fill")
            kpiCard(title: "Grün", cardType: "green", count: totals.green, color: .green, icon: "circle.fill")
            kpiCard(title: "Gelb", cardType: "yellow", count: totals.yellow, color: .yellow, icon: "circle.fill")
            kpiCard(title: "Rot", cardType: "red", count: totals.red, color: .red, icon: "circle.fill")
            kpiCard(title: "Time-Out", cardType: "timeout", count: totals.timeout, color: .orange, icon: "clock.fill")
            kpiCard(title: "Cool-Down", cardType: "cooldown", count: totals.cooldown, color: .cyan, icon: "snowflake")
        }
    }

    private func kpiCard(title: String, cardType: String?, count: Int, color: Color, icon: String) -> some View {
        Button {
            Haptics.impact(.light)
            activeDrilldown = StatisticsDrilldownFilter(
                title: title,
                contextChipLabel: title,
                classIdOverride: nil,
                classNameOverride: nil,
                cardType: cardType,
                tagId: nil,
                tagLabel: nil,
                weekday: nil,
                period: nil
            )
        } label: {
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
                        .foregroundStyle(.secondary.opacity(0.6))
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
            .contentShape(RoundedRectangle(cornerRadius: 16))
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

            // Percentage Breakdown Legend
            let sum = max(1, totals.total)
            HStack(spacing: 12) {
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

    private func tagBreakdownSection(tags: [TagBreakdownItem]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Häufigste Tags")
                .font(.subheadline.weight(.bold))

            StatisticsTagFlowLayout(spacing: 8) {
                ForEach(tags.prefix(12)) { tag in
                    Button {
                        Haptics.impact(.light)
                        activeDrilldown = StatisticsDrilldownFilter(
                            title: tag.label,
                            contextChipLabel: tag.label,
                            classIdOverride: nil,
                            classNameOverride: nil,
                            cardType: nil,
                            tagId: tag.tagId,
                            tagLabel: tag.label,
                            weekday: nil,
                            period: nil
                        )
                    } label: {
                        HStack(spacing: 6) {
                            Circle()
                                .fill(incidentTypeColor(tag.targetType))
                                .frame(width: 7, height: 7)
                            Text("\(tag.label) · \(tag.count)")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.white)
                            Image(systemName: "chevron.right")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(.secondary)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Color(red: 0.11, green: 0.12, blue: 0.17), in: Capsule())
                        .overlay(
                            Capsule()
                                .stroke(Color.white.opacity(0.12), lineWidth: 1)
                        )
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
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
        return VStack(alignment: .leading, spacing: 8) {
            Text("Vorfälle nach Wochentag")
                .font(.subheadline.weight(.bold))

            ForEach(days) { item in
                Button {
                    Haptics.impact(.light)
                    let fullDay = StatisticsCSVBuilder.weekdayFullMap[item.day] ?? item.dayName
                    activeDrilldown = StatisticsDrilldownFilter(
                        title: fullDay,
                        contextChipLabel: "\(fullDay) (\(item.dayName))",
                        classIdOverride: nil,
                        classNameOverride: nil,
                        cardType: nil,
                        tagId: nil,
                        tagLabel: nil,
                        weekday: item.day,
                        period: nil
                    )
                } label: {
                    HStack(spacing: 10) {
                        Text(item.dayName)
                            .font(.caption.weight(.medium))
                            .frame(width: 64, alignment: .leading)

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
                            .frame(width: 26, alignment: .trailing)

                        Image(systemName: "chevron.right")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary.opacity(0.6))
                    }
                    .padding(.vertical, 5)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
    }

    private func periodDistributionCard(periods: [IncidentByPeriod]) -> some View {
        let maxCount = max(1, periods.map(\.count).max() ?? 1)
        return VStack(alignment: .leading, spacing: 8) {
            Text("Vorfälle nach Unterrichtsstunde")
                .font(.subheadline.weight(.bold))

            ForEach(periods) { item in
                Button {
                    Haptics.impact(.light)
                    activeDrilldown = StatisticsDrilldownFilter(
                        title: item.label,
                        contextChipLabel: "\(item.label) (\(item.time))",
                        classIdOverride: nil,
                        classNameOverride: nil,
                        cardType: nil,
                        tagId: nil,
                        tagLabel: nil,
                        weekday: nil,
                        period: item.period
                    )
                } label: {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(item.label)
                                .font(.caption.weight(.medium))
                            Text(item.time)
                                .font(.system(size: 9))
                                .foregroundStyle(.secondary)
                        }
                        .frame(width: 78, alignment: .leading)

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
                            .frame(width: 26, alignment: .trailing)

                        Image(systemName: "chevron.right")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary.opacity(0.6))
                    }
                    .padding(.vertical, 5)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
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
                    activeDrilldown = StatisticsDrilldownFilter(
                        title: "Klasse \(cls.className)",
                        contextChipLabel: "Klasse \(cls.className)",
                        classIdOverride: String(cls.classId),
                        classNameOverride: "Klasse \(cls.className)",
                        cardType: nil,
                        tagId: nil,
                        tagLabel: nil,
                        weekday: nil,
                        period: nil
                    )
                } label: {
                    VStack(spacing: 8) {
                        HStack {
                            Text("Klasse \(cls.className)")
                                .font(.subheadline.weight(.bold))
                            Text("(\(cls.pupilCount))")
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
                                    .foregroundStyle(.secondary.opacity(0.6))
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
                    .contentShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(16)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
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
                                    pupilFilter == filter ? Color.blue : Color.white.opacity(0.06),
                                    in: Capsule()
                                )
                                .foregroundStyle(.white)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            ForEach(filteredPupils.prefix(100)) { pupil in
                Button {
                    Haptics.impact(.light)
                    selectedPupilTarget = PupilProfileTarget(
                        pupilId: pupil.id,
                        fallbackName: pupil.fullName,
                        fallbackClassName: pupil.className
                    )
                } label: {
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(pupil.fullName)
                                .font(.subheadline.weight(.semibold))
                                .lineLimit(1)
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
                        .frame(width: 72)

                        HStack(spacing: 4) {
                            statBadge(count: pupil.green, color: .green)
                            statBadge(count: pupil.yellow, color: .yellow)
                            statBadge(count: pupil.red, color: .red)
                            statBadge(count: pupil.timeout, color: .orange)
                            statBadge(count: pupil.cooldown, color: .cyan)
                        }

                        Image(systemName: "chevron.right")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary.opacity(0.6))
                    }
                    .padding(.vertical, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                Divider()
            }
        }
        .padding(16)
        .background(Color(red: 0.06, green: 0.08, blue: 0.13), in: RoundedRectangle(cornerRadius: 18))
    }

    private func statBadge(count: Int, color: Color) -> some View {
        Text("\(count)")
            .font(.caption2.weight(.bold))
            .frame(minWidth: 20)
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

// MARK: - Drill-down Bottom Sheet

private struct StatisticsDrilldownSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let filter: StatisticsDrilldownFilter
    let selectedClassId: String
    let selectedClassLabel: String?
    let startDate: String?
    let endDate: String?
    let datePresetLabel: String

    @State private var items: [StatisticsIncidentItem] = []
    @State private var total: Int = 0
    @State private var hasMore: Bool = false
    @State private var isLoading: Bool = false
    @State private var isLoadingMore: Bool = false
    @State private var errorMessage: String?
    @State private var searchQuery: String = ""

    @State private var isExporting: Bool = false
    @State private var exportNotice: String?
    @State private var exportError: String?
    @State private var sharePayload: ShareFilePayload?

    @State private var selectedPupilTarget: PupilProfileTarget?

    @State private var loadGeneration: Int = 0
    @State private var loadTask: Task<Void, Never>?
    @State private var debounceTask: Task<Void, Never>?
    @State private var exportGeneration: Int = 0
    @State private var exportTask: Task<Void, Never>?

    private let sheetSurface = Color(red: 0.11, green: 0.12, blue: 0.17)      // #1B1F2B
    private let cardSurface = Color(red: 0.15, green: 0.16, blue: 0.21)       // #252A36
    private let pillSurface = Color(red: 0.09, green: 0.11, blue: 0.15)       // #171B27
    private let inputSurface = Color(red: 0.04, green: 0.05, blue: 0.10)      // #090E19
    private let primaryAccent = Color(red: 0.71, green: 0.77, blue: 1.0)      // #B4C5FF

    private var effectiveClassId: String {
        filter.classIdOverride ?? selectedClassId
    }

    private var canExport: Bool {
        !isExporting && !isLoading && total > 0
    }

    private var contextChips: [String] {
        var chips: [String] = [datePresetLabel]
        let classChip = filter.classNameOverride ?? selectedClassLabel
        if let classChip, !classChip.isEmpty {
            chips.append(classChip)
        }
        if let contextChip = filter.contextChipLabel, !contextChip.isEmpty, contextChip != classChip {
            chips.append(contextChip)
        }
        return chips
    }

    var body: some View {
        VStack(spacing: 0) {
            // Sheet Header Row
            HStack(spacing: 8) {
                HStack(spacing: 8) {
                    Text("Vorfälle · \(filter.title)")
                        .font(.headline.weight(.semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Text("\(total)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Color.white.opacity(0.14), in: Capsule())
                }
                Spacer(minLength: 8)
                Button {
                    Haptics.impact(.light)
                    startCSVExport()
                } label: {
                    HStack(spacing: 5) {
                        if isExporting {
                            ProgressView()
                                .controlSize(.mini)
                                .tint(primaryAccent)
                        } else {
                            Image(systemName: "square.and.arrow.up")
                                .font(.caption.weight(.semibold))
                        }
                        Text("CSV teilen")
                            .font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(primaryAccent.opacity(canExport ? 1.0 : 0.45))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(Color.blue.opacity(canExport ? 0.22 : 0.10), in: Capsule())
                    .overlay(
                        Capsule()
                            .stroke(primaryAccent.opacity(canExport ? 0.30 : 0.12), lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)
                .disabled(!canExport)

                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.secondary)
                        .frame(width: 32, height: 32)
                        .background(cardSurface, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Schließen")
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 8)

            // Active Filter Chips
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(contextChips, id: \.self) { chip in
                        Text(chip)
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(pillSurface, in: Capsule())
                            .overlay(
                                Capsule()
                                    .stroke(Color.white.opacity(0.14), lineWidth: 1)
                            )
                    }
                }
                .padding(.horizontal, 16)
            }
            .padding(.bottom, 8)

            if let exportNotice {
                Text(exportNotice)
                    .font(.caption)
                    .foregroundStyle(.yellow)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color.yellow.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
                    .padding(.horizontal, 16)
                    .padding(.bottom, 6)
            }

            if let exportError {
                Text(exportError)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color.red.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
                    .padding(.horizontal, 16)
                    .padding(.bottom, 6)
            }

            // Search Bar
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                TextField("Schüler*in, Tag oder Notiz suchen…", text: $searchQuery)
                    .font(.subheadline)
                    .foregroundStyle(.white)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                if !searchQuery.isEmpty {
                    Button {
                        searchQuery = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Suche leeren")
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(inputSurface, in: RoundedRectangle(cornerRadius: 12))
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .stroke(Color.white.opacity(0.14), lineWidth: 1)
            )
            .padding(.horizontal, 16)
            .padding(.bottom, 10)

            // List / States
            if isLoading && items.isEmpty {
                Spacer()
                ProgressView("Vorfälle werden geladen…")
                    .tint(primaryAccent)
                Spacer()
            } else if let errorMessage, items.isEmpty {
                Spacer()
                VStack(spacing: 12) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.title2)
                        .foregroundStyle(.red)
                    Text(errorMessage)
                        .font(.subheadline)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.secondary)
                    Button("Erneut versuchen") {
                        startLoad(offset: 0, append: false, query: searchQuery)
                    }
                    .buttonStyle(.bordered)
                }
                .padding(24)
                Spacer()
            } else if items.isEmpty {
                Spacer()
                Text(
                    searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        ? "Keine passenden Vorfälle im gewählten Zeitraum."
                        : "Keine Vorfälle für „\(searchQuery)“ gefunden."
                )
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(24)
                Spacer()
            } else {
                ScrollView {
                    LazyVStack(spacing: 10) {
                        if let errorMessage {
                            HStack {
                                Text(errorMessage)
                                    .font(.caption)
                                    .foregroundStyle(.red)
                                Spacer()
                                Button("Erneut") {
                                    startLoad(offset: 0, append: false, query: searchQuery)
                                }
                                .font(.caption.weight(.bold))
                            }
                            .padding(10)
                            .background(Color.red.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
                        }

                        ForEach(items, id: \.compositeKey) { item in
                            Button {
                                Haptics.impact(.light)
                                selectedPupilTarget = PupilProfileTarget(
                                    pupilId: item.pupilId,
                                    fallbackName: item.pupilName,
                                    fallbackClassName: item.className
                                )
                            } label: {
                                incidentCard(item)
                            }
                            .buttonStyle(.plain)
                        }

                        if hasMore {
                            Button {
                                guard !isLoadingMore && !isLoading else { return }
                                startLoad(offset: items.count, append: true, query: searchQuery)
                            } label: {
                                HStack(spacing: 8) {
                                    if isLoadingMore {
                                        ProgressView()
                                            .controlSize(.small)
                                            .tint(primaryAccent)
                                    }
                                    Text("Mehr laden (\(items.count) von \(total))")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(.white)
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                                .background(pillSurface, in: Capsule())
                                .overlay(
                                    Capsule()
                                        .stroke(Color.white.opacity(0.18), lineWidth: 1)
                                )
                            }
                            .buttonStyle(.plain)
                            .disabled(isLoadingMore)
                            .padding(.top, 4)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 20)
                }
            }
        }
        .background(sheetSurface.ignoresSafeArea())
        .onAppear {
            startLoad(offset: 0, append: false, query: searchQuery)
        }
        .onChange(of: searchQuery) { _, newValue in
            cancelExport()
            debounceTask?.cancel()
            loadTask?.cancel()
            loadGeneration += 1
            let generation = loadGeneration
            debounceTask = Task {
                try? await Task.sleep(nanoseconds: 200_000_000)
                guard !Task.isCancelled, generation == loadGeneration else { return }
                await performLoad(offset: 0, append: false, query: newValue, generation: generation)
            }
        }
        .onDisappear {
            debounceTask?.cancel()
            loadTask?.cancel()
            cancelExport()
        }
        .sheet(item: $selectedPupilTarget) { target in
            PupilBehaviorProfileSheet(target: target)
                .environmentObject(api)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .sheet(item: $sharePayload) { payload in
            ActivityShareSheet(activityItems: [payload.url])
                .presentationDetents([.medium, .large])
        }
    }

    private func incidentCard(_ item: StatisticsIncidentItem) -> some View {
        let color = incidentTypeColor(item.type)
        return HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text("\(item.pupilName) · Klasse \(item.className)")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Spacer()
                    Text(StatisticsCSVBuilder.incidentTypeLabel(item.type))
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(color)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(color.opacity(0.22), in: Capsule())
                }

                HStack(spacing: 6) {
                    if let tagLabel = item.tagLabel, !tagLabel.isEmpty {
                        Text(tagLabel)
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 2)
                            .background(Color.white.opacity(0.10), in: Capsule())
                    }
                    Text(StatisticsCSVBuilder.formatRowTimestamp(item.timestamp, weekday: item.weekday, period: item.period))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    if let teacher = item.teacherShort, !teacher.isEmpty {
                        Text("· \(teacher)")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.secondary)
                    }
                }
                .lineLimit(1)

                if let note = item.note?.trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty {
                    Text(note)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary.opacity(0.7))
        }
        .padding(14)
        .background(cardSurface, in: RoundedRectangle(cornerRadius: 16))
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(Color.white.opacity(0.10), lineWidth: 1)
        )
        .contentShape(RoundedRectangle(cornerRadius: 16))
    }

    private func startLoad(offset: Int, append: Bool, query: String) {
        debounceTask?.cancel()
        loadTask?.cancel()
        loadGeneration += 1
        let generation = loadGeneration
        loadTask = Task {
            await performLoad(offset: offset, append: append, query: query, generation: generation)
        }
    }

    @MainActor
    private func performLoad(offset: Int, append: Bool, query: String, generation: Int) async {
        if append {
            isLoadingMore = true
        } else {
            isLoading = true
        }
        errorMessage = nil

        do {
            let trimmedQ = query.trimmingCharacters(in: .whitespacesAndNewlines)
            let res = try await api.getStatisticsIncidents(
                classId: effectiveClassId,
                startDate: startDate,
                endDate: endDate,
                cardType: filter.cardType,
                tagId: filter.tagId,
                weekday: filter.weekday,
                period: filter.period,
                q: trimmedQ.isEmpty ? nil : trimmedQ,
                limit: 50,
                offset: offset
            )
            guard !Task.isCancelled, generation == loadGeneration else { return }
            if append {
                var seen = Set(items.map(\.compositeKey))
                let fresh = res.items.filter { seen.insert($0.compositeKey).inserted }
                items.append(contentsOf: fresh)
            } else {
                items = res.items
            }
            total = res.total
            hasMore = res.hasMore
            isLoading = false
            isLoadingMore = false
        } catch {
            guard !Task.isCancelled, generation == loadGeneration else { return }
            isLoading = false
            isLoadingMore = false
            errorMessage = error.localizedDescription
        }
    }

    private func cancelExport() {
        exportTask?.cancel()
        exportGeneration += 1
        isExporting = false
        exportNotice = nil
        exportError = nil
    }

    private func startCSVExport() {
        guard canExport else { return }
        exportTask?.cancel()
        exportGeneration += 1
        let generation = exportGeneration
        let activeQuery = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        isExporting = true
        exportNotice = nil
        exportError = nil

        exportTask = Task {
            await performCSVExport(query: activeQuery, generation: generation)
        }
    }

    @MainActor
    private func performCSVExport(query: String, generation: Int) async {
        do {
            var collected: [StatisticsIncidentItem] = []
            var seen = Set<String>()
            var offset = 0
            var more = true
            var totalReported = total

            while more && collected.count < StatisticsCSVBuilder.maxRows {
                let res = try await api.getStatisticsIncidents(
                    classId: effectiveClassId,
                    startDate: startDate,
                    endDate: endDate,
                    cardType: filter.cardType,
                    tagId: filter.tagId,
                    weekday: filter.weekday,
                    period: filter.period,
                    q: query.isEmpty ? nil : query,
                    limit: StatisticsCSVBuilder.pageLimit,
                    offset: offset
                )
                guard !Task.isCancelled, generation == exportGeneration else { return }
                totalReported = res.total
                if res.items.isEmpty { break }
                for item in res.items where seen.insert(item.compositeKey).inserted {
                    collected.append(item)
                }
                offset += res.items.count
                more = res.hasMore
            }

            guard !Task.isCancelled, generation == exportGeneration else { return }

            let truncated = totalReported > StatisticsCSVBuilder.maxRows
                || collected.count > StatisticsCSVBuilder.maxRows
                || (more && collected.count >= StatisticsCSVBuilder.maxRows)
            let exportRows = Array(collected.prefix(StatisticsCSVBuilder.maxRows))

            guard !exportRows.isEmpty else {
                isExporting = false
                exportNotice = "Keine Vorfälle für den Export vorhanden."
                return
            }

            let csv = StatisticsCSVBuilder.buildCSV(items: exportRows)
            let fileName = StatisticsCSVBuilder.buildFilename(
                classId: effectiveClassId,
                cardType: filter.cardType,
                weekday: filter.weekday,
                period: filter.period,
                tagId: filter.tagId,
                startDate: startDate,
                endDate: endDate
            )
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)
            try csv.write(to: url, atomically: true, encoding: .utf8)

            guard !Task.isCancelled, generation == exportGeneration else { return }
            if truncated {
                exportNotice = StatisticsCSVBuilder.truncationNotice(totalReported: totalReported)
            }
            isExporting = false
            sharePayload = ShareFilePayload(url: url)
        } catch {
            guard !Task.isCancelled, generation == exportGeneration else { return }
            isExporting = false
            exportError = error.localizedDescription
        }
    }
}

// MARK: - Pupil Behavior Profile Sheet

private struct PupilBehaviorProfileSheet: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss

    let target: PupilProfileTarget

    @State private var profile: PupilBehaviorProfile?
    @State private var isLoading = false
    @State private var errorMessage: String?

    private let sheetSurface = Color(red: 0.11, green: 0.12, blue: 0.17)
    private let cardSurface = Color(red: 0.15, green: 0.16, blue: 0.21)

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if isLoading && profile == nil {
                        ProgressView("Verhaltensprofil wird geladen…")
                            .frame(maxWidth: .infinity)
                            .padding(.top, 48)
                    } else if let errorMessage, profile == nil {
                        VStack(spacing: 12) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .font(.title2)
                                .foregroundStyle(.red)
                            Text(errorMessage)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                            Button("Erneut versuchen") {
                                Task { await loadProfile() }
                            }
                            .buttonStyle(.bordered)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 40)
                    } else if let profile {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text("Stufe \(profile.calculation.currentStage): \(profile.calculation.stageInfo.title)")
                                    .font(.headline.weight(.bold))
                                Spacer()
                                Text(profile.pupil.currentRank)
                                    .font(.caption.weight(.bold))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 4)
                                    .background(Color.blue.opacity(0.24), in: Capsule())
                                    .foregroundStyle(.white)
                            }
                            Text("Verhaltensnote: \(profile.calculation.behaviorGrade)")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                            if !profile.calculation.stageInfo.description.isEmpty {
                                Text(profile.calculation.stageInfo.description)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Divider()
                            HStack(spacing: 8) {
                                profileStatChip(label: "Grün", count: profile.calculation.stats.greenCount, color: .green)
                                profileStatChip(label: "Gelb", count: profile.calculation.stats.yellowCount, color: .yellow)
                                profileStatChip(label: "Rot", count: profile.calculation.stats.redCount, color: .red)
                                profileStatChip(label: "Time-Out", count: profile.calculation.stats.timeoutCount, color: .orange)
                            }
                        }
                        .padding(14)
                        .background(cardSurface, in: RoundedRectangle(cornerRadius: 16))

                        VStack(alignment: .leading, spacing: 10) {
                            Text("Pädagogische Maßnahmen")
                                .font(.subheadline.weight(.bold))

                            if let actions = profile.actions, !actions.isEmpty {
                                ForEach(actions) { action in
                                    VStack(alignment: .leading, spacing: 4) {
                                        HStack {
                                            Text("Stufe \(action.stage_level): \(action.stage_title)")
                                                .font(.subheadline.weight(.semibold))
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
                                        if let dateStr = action.action_date ?? action.created_at {
                                            Text(EscalationDateHelper.formatViennaDateTime(dateStr))
                                                .font(.caption2)
                                                .foregroundStyle(.tertiary)
                                        }
                                    }
                                    .padding(.vertical, 4)
                                    Divider()
                                }
                            } else {
                                Text("Noch keine pädagogischen Maßnahmen dokumentiert.")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(cardSurface, in: RoundedRectangle(cornerRadius: 16))
                    }
                }
                .padding(16)
            }
            .background(sheetSurface.ignoresSafeArea())
            .navigationTitle(profile?.pupil.fullName ?? target.fallbackName ?? "Verhaltensprofil")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if let cls = profile?.pupil.className ?? target.fallbackClassName {
                        Text("Klasse \(cls)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
        }
        .task(id: target.pupilId) {
            await loadProfile()
        }
    }

    private func profileStatChip(label: String, count: Int, color: Color) -> some View {
        VStack(spacing: 2) {
            Text("\(count)")
                .font(.headline.weight(.bold))
                .foregroundStyle(color)
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(color.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
    }

    @MainActor
    private func loadProfile() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            profile = try await api.getPupilBehaviorProfile(pupilId: target.pupilId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - UIKit Share Sheet & Flow Layout Helpers

private struct ActivityShareSheet: UIViewControllerRepresentable {
    let activityItems: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
    }

    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

private struct StatisticsTagFlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var currentX: CGFloat = 0
        var currentY: CGFloat = 0
        var lineHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if currentX + size.width > maxWidth, currentX > 0 {
                currentX = 0
                currentY += lineHeight + spacing
                lineHeight = 0
            }
            lineHeight = max(lineHeight, size.height)
            currentX += size.width + spacing
        }
        return CGSize(width: maxWidth.isFinite ? maxWidth : currentX, height: currentY + lineHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var currentX = bounds.minX
        var currentY = bounds.minY
        var lineHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if currentX + size.width > bounds.maxX, currentX > bounds.minX {
                currentX = bounds.minX
                currentY += lineHeight + spacing
                lineHeight = 0
            }
            subview.place(at: CGPoint(x: currentX, y: currentY), proposal: ProposedViewSize(size))
            lineHeight = max(lineHeight, size.height)
            currentX += size.width + spacing
        }
    }
}

private func incidentTypeColor(_ type: String) -> Color {
    switch type {
    case "green": return .green
    case "yellow": return .yellow
    case "red": return .red
    case "timeout": return .orange
    case "cooldown": return .cyan
    case "stage_action": return Color(red: 0.71, green: 0.77, blue: 1.0)
    default: return .secondary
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
