@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Circle
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Numbers
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.CardsSummary
import at.ac.mstelfs.smile.data.CardsSummaryTotals
import at.ac.mstelfs.smile.data.ClassBreakdownItem
import at.ac.mstelfs.smile.data.PupilCardStat
import at.ac.mstelfs.smile.data.StatisticsResponse
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.ui.theme.smileColors
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters

private enum class StatsDatePreset(val label: String) {
    All("Gesamt"),
    Week("Diese Woche"),
    Last30("Letzte 30 Tage"),
    SchoolYear("Schuljahr"),
    Custom("Benutzerdefiniert"),
}

private val isoDateFormatter: DateTimeFormatter = DateTimeFormatter.ISO_LOCAL_DATE
private val displayDateFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("dd.MM.yyyy")

private fun computePresetBounds(preset: StatsDatePreset, today: LocalDate = LocalDate.now()): Pair<LocalDate?, LocalDate?> =
    when (preset) {
        StatsDatePreset.All -> null to null
        StatsDatePreset.Week -> today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)) to today
        StatsDatePreset.Last30 -> today.minusDays(29) to today
        StatsDatePreset.SchoolYear -> {
            val startYear = if (today.monthValue >= 9) today.year else today.year - 1
            LocalDate.of(startYear, 9, 1) to today
        }
        StatsDatePreset.Custom -> today.minusDays(29) to today
    }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StatisticsScreen(viewModel: StatisticsViewModel, refreshTrigger: Int = 0) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Default when opening "Schulstatistik" is ALWAYS "all" (Alle Klassen) for everyone.
    val uiState by viewModel.uiState.collectAsState()
    val selectedClassId = uiState.selectedClassId
    var datePreset by remember { mutableStateOf(StatsDatePreset.All) }
    var customStartDate by remember { mutableStateOf(LocalDate.now().minusDays(29)) }
    var customEndDate by remember { mutableStateOf(LocalDate.now()) }
    val stats = uiState.stats
    val isLoading = uiState.isLoading
    var isRefreshing by remember { mutableStateOf(false) }
    val errorMessage = uiState.errorMessage
    val searchQuery = uiState.searchQuery
    val pupilFilter = uiState.pupilFilter

    val activeStartDate: String? = when (datePreset) {
        StatsDatePreset.All -> null
        StatsDatePreset.Custom -> customStartDate.format(isoDateFormatter)
        else -> computePresetBounds(datePreset).first?.format(isoDateFormatter)
    }
    val activeEndDate: String? = when (datePreset) {
        StatsDatePreset.All -> null
        StatsDatePreset.Custom -> customEndDate.format(isoDateFormatter)
        else -> computePresetBounds(datePreset).second?.format(isoDateFormatter)
    }

    suspend fun triggerRefresh() {
        isRefreshing = true
        try {
            viewModel.loadStatistics()
        } finally {
            isRefreshing = false
        }
    }

    var lastHandledRefresh by remember { mutableIntStateOf(refreshTrigger) }

    LaunchedEffect(activeStartDate, activeEndDate) {
        viewModel.setDateRange(activeStartDate, activeEndDate)
    }
    LaunchedEffect(viewModel, selectedClassId, activeStartDate, activeEndDate) {
        viewModel.ensureLoaded()
    }
    LaunchedEffect(refreshTrigger) {
        if (refreshTrigger != lastHandledRefresh) {
            lastHandledRefresh = refreshTrigger
            triggerRefresh()
        }
    }

    val filteredPupils = (stats?.pupilCardStats ?: emptyList()).filter { p ->
        val matchesSearch = searchQuery.isEmpty() ||
            p.fullName.contains(searchQuery, ignoreCase = true) ||
            p.className.contains(searchQuery, ignoreCase = true)
        if (!matchesSearch) return@filter false
        when (pupilFilter) {
            PupilFilter.All -> true
            PupilFilter.HasCards -> p.total > 0
            PupilFilter.Green -> p.green > 0
            PupilFilter.Yellow -> p.yellow > 0
            PupilFilter.Red -> p.red > 0
            PupilFilter.Timeout -> p.timeout > 0
        }
    }

    val colors = MaterialTheme.smileColors
    Column(modifier = Modifier.fillMaxSize().background(colors.background)) {
        // Filter bar + search
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.surfaceCard)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Karten- & Vorfallsstatistik", color = colors.textPrimary, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text("Rein faktenbasierte Übersicht nach Farben, Zeiten und Klassen", color = colors.textSecondary, fontSize = 11.sp)
                }
                var menuExpanded by remember { mutableStateOf(false) }
                val selectedLabel = if (selectedClassId == "all") "Alle Klassen (Schulweit)"
                    else stats?.classes?.firstOrNull { it.id.toString() == selectedClassId }?.let { "Klasse ${it.name}" } ?: "Alle Klassen"
                Box {
                    Row(
                        modifier = Modifier
                            .background(colors.blue.copy(alpha = if (colors.isDark) 0.22f else 0.12f), CircleShape)
                            .clickable { menuExpanded = true }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(Icons.Default.FilterList, contentDescription = null, tint = if (colors.isDark) Color.White else colors.blue, modifier = Modifier.size(14.dp))
                        Text(selectedLabel, color = if (colors.isDark) Color.White else colors.blue, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        Icon(Icons.Default.ExpandMore, contentDescription = null, tint = if (colors.isDark) Color.White else colors.blue, modifier = Modifier.size(12.dp))
                    }
                    DropdownMenu(expanded = menuExpanded, onDismissRequest = { menuExpanded = false }) {
                        DropdownMenuItem(
                            text = {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text("Alle Klassen (Schulweit)")
                                    if (selectedClassId == "all") { Spacer(Modifier.width(6.dp)); Icon(Icons.Default.Check, contentDescription = null, modifier = Modifier.size(14.dp)) }
                                }
                            },
                            onClick = { viewModel.selectClass("all"); menuExpanded = false },
                        )
                        (stats?.classes ?: emptyList()).forEach { cls ->
                            DropdownMenuItem(
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text("Klasse ${cls.name}")
                                        if (selectedClassId == cls.id.toString()) { Spacer(Modifier.width(6.dp)); Icon(Icons.Default.Check, contentDescription = null, modifier = Modifier.size(14.dp)) }
                                    }
                                },
                                onClick = { viewModel.selectClass(cls.id.toString()); menuExpanded = false },
                            )
                        }
                    }
                }
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                StatsDatePreset.entries.forEach { preset ->
                    val isSelected = datePreset == preset
                    Text(
                        preset.label,
                        color = if (isSelected) (if (colors.isDark) Color.White else colors.blue) else colors.textSecondary,
                        fontSize = 12.sp,
                        fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                        modifier = Modifier
                            .background(
                                if (isSelected) colors.blue.copy(alpha = if (colors.isDark) 0.28f else 0.14f) else colors.surfaceSubtle,
                                CircleShape,
                            )
                            .clickable { datePreset = preset }
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
            }

            if (datePreset == StatsDatePreset.Custom) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedButton(
                        onClick = {
                            android.app.DatePickerDialog(
                                context,
                                { _, y, m, d ->
                                    val picked = LocalDate.of(y, m + 1, d)
                                    customStartDate = picked
                                    if (picked.isAfter(customEndDate)) {
                                        customEndDate = picked
                                    }
                                },
                                customStartDate.year, customStartDate.monthValue - 1, customStartDate.dayOfMonth,
                            ).show()
                        },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                    ) {
                        Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(14.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Von: ${customStartDate.format(displayDateFormatter)}", fontSize = 12.sp)
                    }
                    OutlinedButton(
                        onClick = {
                            android.app.DatePickerDialog(
                                context,
                                { _, y, m, d ->
                                    val picked = LocalDate.of(y, m + 1, d)
                                    customEndDate = picked
                                    if (picked.isBefore(customStartDate)) {
                                        customStartDate = picked
                                    }
                                },
                                customEndDate.year, customEndDate.monthValue - 1, customEndDate.dayOfMonth,
                            ).show()
                        },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                    ) {
                        Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(14.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Bis: ${customEndDate.format(displayDateFormatter)}", fontSize = 12.sp)
                    }
                    Spacer(Modifier.weight(1f))
                    TextButton(onClick = { datePreset = StatsDatePreset.All }) {
                        Text("Zurücksetzen", fontSize = 12.sp, color = colors.blue)
                    }
                }
            }

            OutlinedTextField(
                value = searchQuery,
                onValueChange = { viewModel.updateSearchQuery(it) },
                placeholder = { Text("Schüler*in oder Klasse suchen…", fontSize = 13.sp) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            )
        }

        errorMessage?.let { error ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.red.copy(alpha = 0.12f))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, tint = colors.red, modifier = Modifier.size(16.dp))
                Text(error, color = colors.red, fontSize = 12.sp, modifier = Modifier.weight(1f))
                TextButton(onClick = { scope.launch { viewModel.loadStatistics() } }) {
                    Text("Erneut", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }
            }
        }

        PullToRefreshBox(
            isRefreshing = isRefreshing,
            onRefresh = { scope.launch { triggerRefresh() } },
            modifier = Modifier.weight(1f).fillMaxWidth(),
        ) {
            if (isLoading && stats == null) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        CircularProgressIndicator()
                        Text("Statistik wird geladen…", color = colors.textSecondary, fontSize = 13.sp, modifier = Modifier.padding(top = 20.dp))
                    }
                }
            } else {
                val totals = stats?.cardsSummary?.totals
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                ) {
                    if (totals != null) {
                        item { KpiGrid(totals) }
                        item { DistributionCard(totals) }
                        stats?.cardsSummary?.let { summary ->
                            item { TemporalSection(summary) }
                        }
                    }
                    val classes = stats?.classBreakdown
                    if (!classes.isNullOrEmpty()) {
                        item { ClassBreakdownSection(classes) }
                    }
                    item {
                        PupilStatsSection(
                            filteredPupils = filteredPupils,
                            pupilFilter = pupilFilter,
                            onFilterChange = { viewModel.selectPupilFilter(it) },
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KpiGrid(totals: CardsSummaryTotals) {
    val colors = MaterialTheme.smileColors
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        maxItemsInEachRow = 2,
    ) {
        listOf(
            Kpi("Gesamt", totals.total, colors.textPrimary, Icons.Default.Numbers),
            Kpi("Grün", totals.green, colors.green, Icons.Default.Circle),
            Kpi("Gelb", totals.yellow, colors.yellow, Icons.Default.Circle),
            Kpi("Rot", totals.red, colors.red, Icons.Default.Circle),
            Kpi("Time-Out", totals.timeout, colors.orange, Icons.Default.Schedule),
            Kpi("Cool-Down", totals.cooldown, colors.cyan, Icons.Default.AcUnit),
        ).forEach { kpi ->
            Column(
                modifier = Modifier
                    .fillMaxWidth(0.48f)
                    .background(colors.surfaceRow, RoundedCornerShape(16.dp))
                    .border(1.dp, colors.hairline, RoundedCornerShape(16.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(kpi.icon, contentDescription = null, tint = kpi.color, modifier = Modifier.size(14.dp))
                    Text(kpi.title, color = colors.textSecondary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                Text(kpi.count.toString(), color = kpi.color, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold)
            }
        }
    }
}

private data class Kpi(val title: String, val count: Int, val color: Color, val icon: androidx.compose.ui.graphics.vector.ImageVector)

@Composable
private fun DistributionCard(totals: CardsSummaryTotals) {
    val colors = MaterialTheme.smileColors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.surfaceRow, RoundedCornerShape(18.dp))
            .border(1.dp, colors.hairline, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Farbverteilung der Einträge", color = colors.textPrimary, fontWeight = FontWeight.Bold, fontSize = 14.sp)
            Text("${totals.total} Einträge", color = colors.textSecondary, fontSize = 12.sp)
        }
        ColorDistributionBar(totals.green, totals.yellow, totals.red, totals.timeout, totals.cooldown, height = 22.dp)
        val sum = maxOf(1, totals.total)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            LegendDot("Grün", totals.green, totals.green * 100 / sum, colors.green)
            LegendDot("Gelb", totals.yellow, totals.yellow * 100 / sum, colors.yellow)
            LegendDot("Rot", totals.red, totals.red * 100 / sum, colors.red)
            LegendDot("Time-Out", totals.timeout, totals.timeout * 100 / sum, colors.orange)
            LegendDot("Cool-Down", totals.cooldown, totals.cooldown * 100 / sum, colors.cyan)
        }
    }
}

@Composable
private fun LegendDot(label: String, count: Int, pct: Int, color: Color) {
    val colors = MaterialTheme.smileColors
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(7.dp).background(color, CircleShape))
        Text("$label: $count ($pct%)", color = colors.textSecondary, fontSize = 11.sp)
    }
}

@Composable
private fun TemporalSection(summary: CardsSummary) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        DayDistributionCard(summary.incidentsByDayOfWeek)
        PeriodDistributionCard(summary.incidentsByPeriod)
    }
}

@Composable
private fun DayDistributionCard(days: List<at.ac.mstelfs.smile.data.IncidentByDayOfWeek>) {
    val colors = MaterialTheme.smileColors
    val maxCount = maxOf(1, days.maxOfOrNull { it.count } ?: 1)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.surfaceRow, RoundedCornerShape(18.dp))
            .border(1.dp, colors.hairline, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Vorfälle nach Wochentag", color = colors.textPrimary, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        days.forEach { item ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(item.dayName, color = colors.textSecondary, fontSize = 12.sp, modifier = Modifier.width(80.dp))
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(10.dp)
                        .clip(CircleShape)
                        .background(colors.overlaySubtle),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(if (maxCount == 0) 0f else item.count.toFloat() / maxCount)
                            .clip(CircleShape)
                            .background(colors.orange),
                    )
                }
                Text(item.count.toString(), color = colors.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(28.dp))
            }
        }
    }
}

@Composable
private fun PeriodDistributionCard(periods: List<at.ac.mstelfs.smile.data.IncidentByPeriod>) {
    val colors = MaterialTheme.smileColors
    val maxCount = maxOf(1, periods.maxOfOrNull { it.count } ?: 1)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.surfaceRow, RoundedCornerShape(18.dp))
            .border(1.dp, colors.hairline, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Vorfälle nach Unterrichtsstunde", color = colors.textPrimary, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        periods.forEach { item ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.width(85.dp)) {
                    Text(item.label, color = colors.textSecondary, fontSize = 12.sp)
                    Text(item.time, color = colors.textMuted, fontSize = 9.sp)
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(10.dp)
                        .clip(CircleShape)
                        .background(colors.overlaySubtle),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(if (maxCount == 0) 0f else item.count.toFloat() / maxCount)
                            .clip(CircleShape)
                            .background(colors.red.copy(alpha = 0.85f)),
                    )
                }
                Text(item.count.toString(), color = colors.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(28.dp))
            }
        }
    }
}

@Composable
private fun ClassBreakdownSection(classes: List<ClassBreakdownItem>) {
    val colors = MaterialTheme.smileColors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.surfaceRow, RoundedCornerShape(18.dp))
            .border(1.dp, colors.hairline, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Klassenübersicht", color = colors.textPrimary, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        classes.forEach { cls ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.surfaceSubtle, RoundedCornerShape(12.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Klasse ${cls.className}", color = colors.textPrimary, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Text(" (${cls.pupilCount} Schüler*innen)", color = colors.textSecondary, fontSize = 11.sp)
                    Spacer(Modifier.weight(1f))
                    StatBadge(cls.green, colors.green)
                    StatBadge(cls.yellow, colors.yellow)
                    StatBadge(cls.red, colors.red)
                    StatBadge(cls.timeout, colors.orange)
                    StatBadge(cls.cooldown, colors.cyan)
                }
                ColorDistributionBar(cls.green, cls.yellow, cls.red, cls.timeout, cls.cooldown, height = 8.dp)
            }
        }
    }
}

@Composable
private fun PupilStatsSection(
    filteredPupils: List<PupilCardStat>,
    pupilFilter: PupilFilter,
    onFilterChange: (PupilFilter) -> Unit,
) {
    val colors = MaterialTheme.smileColors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.surfaceRow, RoundedCornerShape(18.dp))
            .border(1.dp, colors.hairline, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Schülerübersicht (${filteredPupils.size})", color = colors.textPrimary, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            PupilFilter.entries.forEach { filter ->
                val isSelected = pupilFilter == filter
                Row(
                    modifier = Modifier
                        .background(if (isSelected) colors.blue else colors.surfaceSubtle, CircleShape)
                        .clickable { onFilterChange(filter) }
                        .padding(horizontal = 10.dp, vertical = 5.dp),
                ) {
                    Text(
                        filter.label,
                        color = if (isSelected) Color.White else colors.textSecondary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
        filteredPupils.take(100).forEach { pupil ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(pupil.fullName, color = colors.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    Text("Klasse ${pupil.className}", color = colors.textMuted, fontSize = 10.sp)
                }
                ColorDistributionBar(pupil.green, pupil.yellow, pupil.red, pupil.timeout, pupil.cooldown, height = 8.dp, modifier = Modifier.width(90.dp))
                StatBadge(pupil.green, colors.green)
                StatBadge(pupil.yellow, colors.yellow)
                StatBadge(pupil.red, colors.red)
                StatBadge(pupil.timeout, colors.orange)
                StatBadge(pupil.cooldown, colors.cyan)
            }
        }
    }
}

@Composable
private fun StatBadge(count: Int, color: Color) {
    val colors = MaterialTheme.smileColors
    Text(
        count.toString(),
        color = if (count > 0) color else colors.textDisabled,
        fontSize = 10.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier
            .background(if (count > 0) color.copy(alpha = 0.16f) else colors.overlaySubtle, RoundedCornerShape(5.dp))
            .padding(horizontal = 5.dp, vertical = 2.dp),
    )
}

/** Proportional color bar showing Grün, Gelb, Rot, Time-Out, Cool-Down (port of `ColorDistributionBar`). */
@Composable
fun ColorDistributionBar(
    green: Int,
    yellow: Int,
    red: Int,
    timeout: Int,
    cooldown: Int,
    height: androidx.compose.ui.unit.Dp,
    modifier: Modifier = Modifier,
) {
    val colors = MaterialTheme.smileColors
    val total = green + yellow + red + timeout + cooldown
    val segments = listOf(
        colors.green to green,
        colors.yellow to yellow,
        colors.red to red,
        colors.orange to timeout,
        colors.cyan to cooldown,
    )
    Row(
        modifier = modifier
            .height(height)
            .clip(CircleShape)
            .background(if (total == 0) colors.overlaySubtle else Color.Transparent),
        horizontalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        if (total == 0) {
            Box(Modifier.weight(1f).fillMaxSize().background(colors.overlaySubtle))
        } else {
            segments.forEach { (color, count) ->
                if (count > 0) {
                    Box(
                        Modifier
                            .weight(count.toFloat())
                            .fillMaxSize()
                            .background(color),
                    )
                }
            }
        }
    }
}
