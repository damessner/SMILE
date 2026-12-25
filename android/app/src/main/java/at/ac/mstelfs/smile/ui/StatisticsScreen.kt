@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Circle
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.Numbers
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.CardsSummary
import at.ac.mstelfs.smile.data.CardsSummaryTotals
import at.ac.mstelfs.smile.data.ClassBreakdownItem
import at.ac.mstelfs.smile.data.PupilCardStat
import at.ac.mstelfs.smile.data.StatisticsIncidentItem
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val displayDateFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("dd.MM.yyyy")
private val displayDateTimeFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("dd.MM.yyyy, HH:mm")

private fun formatStatsTimestamp(iso: String): String {
    return try {
        val instant = Instant.parse(iso)
        instant.atZone(ZoneId.systemDefault()).format(displayDateTimeFormatter)
    } catch (_: Exception) {
        iso.take(16).replace('T', ' ')
    }
}

private fun formatStatsDateRangeLabel(
    preset: StatsDatePreset,
    startDate: String?,
    endDate: String?,
): String {
    if (preset == StatsDatePreset.All || (startDate == null && endDate == null)) {
        return StatsDatePreset.All.label
    }
    return "${startDate ?: "–"} bis ${endDate ?: "–"}"
}

private fun incidentTypeColor(type: String): Color = when (type) {
    "green" -> Green
    "yellow" -> Yellow
    "red" -> Red
    "timeout" -> Orange
    "cooldown" -> Cyan
    else -> Color(0xFF60A5FA)
}

private fun incidentTypeLabel(type: String): String = when (type) {
    "green" -> "Grüne Karte"
    "yellow" -> "Gelbe Karte"
    "red" -> "Rote Karte"
    "timeout" -> "Time-Out"
    "cooldown" -> "Cool-Down"
    "stage_action" -> "Maßnahme"
    else -> type
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StatisticsScreen(viewModel: StatisticsViewModel, refreshTrigger: Int = 0) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Default when opening "Schulstatistik" is ALWAYS "all" (Alle Klassen) for everyone.
    val uiState by viewModel.uiState.collectAsState()
    val selectedClassId = uiState.selectedClassId
    val datePreset = uiState.datePreset
    val customStartDate = uiState.customStartDate
    val customEndDate = uiState.customEndDate
    val activeStartDate = uiState.startDate
    val activeEndDate = uiState.endDate
    val stats = uiState.stats
    val isLoading = uiState.isLoading
    var isRefreshing by remember { mutableStateOf(false) }
    val errorMessage = uiState.errorMessage
    val searchQuery = uiState.searchQuery
    val pupilFilter = uiState.pupilFilter
    val visiblePupilLimit = uiState.visiblePupilLimit

    suspend fun triggerRefresh() {
        isRefreshing = true
        try {
            viewModel.loadStatistics()
        } finally {
            isRefreshing = false
        }
    }

    var lastHandledRefresh by remember { mutableIntStateOf(refreshTrigger) }

    LaunchedEffect(viewModel, selectedClassId, activeStartDate, activeEndDate) {
        viewModel.ensureLoaded()
    }
    LaunchedEffect(refreshTrigger) {
        if (refreshTrigger != lastHandledRefresh) {
            lastHandledRefresh = refreshTrigger
            triggerRefresh()
        }
    }

    val selectedClassLabel = if (selectedClassId == "all") {
        "Alle Klassen (Schulweit)"
    } else {
        stats?.classes?.firstOrNull { it.id.toString() == selectedClassId }?.let { "Klasse ${it.name}" }
            ?: "Alle Klassen"
    }
    val dateRangeLabel = formatStatsDateRangeLabel(datePreset, activeStartDate, activeEndDate)

    val filteredPupils = remember(stats?.pupilCardStats, searchQuery, pupilFilter) {
        filterPupilCardStats(stats?.pupilCardStats ?: emptyList(), searchQuery, pupilFilter)
    }
    val visiblePupils = remember(filteredPupils, visiblePupilLimit) {
        filteredPupils.take(visiblePupilLimit)
    }
    val remainingPupils = (filteredPupils.size - visiblePupils.size).coerceAtLeast(0)

    Column(modifier = Modifier.fillMaxSize().background(SmileBackground)) {
        // Filter bar + search
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SmileSurfaceCard)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Karten- & Vorfallsstatistik", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text("Rein faktenbasierte Übersicht nach Farben, Zeiten und Klassen", color = Color.White.copy(alpha = 0.6f), fontSize = 11.sp)
                }
                var menuExpanded by remember { mutableStateOf(false) }
                Box {
                    Row(
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(Color(0xFF3B82F6).copy(alpha = 0.22f), CircleShape)
                            .clickable { menuExpanded = true }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(Icons.Default.FilterList, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                        Text(selectedClassLabel, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        Icon(Icons.Default.ExpandMore, contentDescription = null, tint = Color.White, modifier = Modifier.size(12.dp))
                    }
                    DropdownMenu(expanded = menuExpanded, onDismissRequest = { menuExpanded = false }) {
                        DropdownMenuItem(
                            text = {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text("Alle Klassen (Schulweit)")
                                    if (selectedClassId == "all") {
                                        Spacer(Modifier.width(6.dp))
                                        Icon(Icons.Default.Check, contentDescription = null, modifier = Modifier.size(14.dp))
                                    }
                                }
                            },
                            onClick = { viewModel.selectClass("all"); menuExpanded = false },
                        )
                        (stats?.classes ?: emptyList()).forEach { cls ->
                            DropdownMenuItem(
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text("Klasse ${cls.name}")
                                        if (selectedClassId == cls.id.toString()) {
                                            Spacer(Modifier.width(6.dp))
                                            Icon(Icons.Default.Check, contentDescription = null, modifier = Modifier.size(14.dp))
                                        }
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
                        color = if (isSelected) Color.White else Color.White.copy(alpha = 0.65f),
                        fontSize = 12.sp,
                        fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(
                                if (isSelected) Color(0xFF3B82F6).copy(alpha = 0.28f) else SmileSurfaceRow,
                                CircleShape,
                            )
                            .clickable { viewModel.selectDatePreset(preset) }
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
                                    val nextEnd = if (picked.isAfter(customEndDate)) picked else customEndDate
                                    viewModel.updateCustomDateRange(picked, nextEnd)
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
                                    val nextStart = if (picked.isBefore(customStartDate)) picked else customStartDate
                                    viewModel.updateCustomDateRange(nextStart, picked)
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
                    TextButton(onClick = { viewModel.selectDatePreset(StatsDatePreset.All) }) {
                        Text("Zurücksetzen", fontSize = 12.sp, color = Color(0xFF60A5FA))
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

        if (stats != null && errorMessage != null) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFFF87171).copy(alpha = 0.12f))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171), modifier = Modifier.size(16.dp))
                Text(errorMessage, color = Color(0xFFF87171), fontSize = 12.sp, modifier = Modifier.weight(1f))
                TextButton(onClick = { scope.launch { viewModel.loadStatistics() } }) {
                    Text("Erneut laden", fontWeight = FontWeight.Bold, fontSize = 12.sp)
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
                        Text("Statistik wird geladen…", color = Color.White.copy(alpha = 0.7f), fontSize = 13.sp, modifier = Modifier.padding(top = 20.dp))
                    }
                }
            } else if (stats == null) {
                Box(
                    modifier = Modifier.fillMaxSize().padding(20.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
                            .padding(20.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            Icons.Default.Warning,
                            contentDescription = null,
                            tint = Color(0xFFF87171),
                            modifier = Modifier.size(28.dp),
                        )
                        Text(
                            "Statistik konnte nicht geladen werden",
                            color = Color.White,
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                            textAlign = TextAlign.Center,
                        )
                        if (!errorMessage.isNullOrBlank()) {
                            Text(
                                errorMessage,
                                color = Color.White.copy(alpha = 0.65f),
                                fontSize = 12.sp,
                                textAlign = TextAlign.Center,
                            )
                        }
                        Button(onClick = { scope.launch { viewModel.loadStatistics() } }) {
                            Text("Erneut laden", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            } else {
                val totals = stats.cardsSummary?.totals
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                ) {
                    if (totals != null) {
                        item(key = "kpi-grid") {
                            KpiGrid(
                                totals = totals,
                                onSelectKpi = { kpi ->
                                    scope.launch {
                                        viewModel.openIncidentDrilldown(
                                            title = kpi.drilldownTitle,
                                            subtitle = "$selectedClassLabel · $dateRangeLabel",
                                            classId = selectedClassId,
                                            cardType = kpi.cardType,
                                        )
                                    }
                                },
                            )
                        }
                        item(key = "distribution-card") { DistributionCard(totals) }
                        stats.cardsSummary?.let { summary ->
                            item(key = "temporal-section") { TemporalSection(summary) }
                        }
                    }
                    val classes = stats.classBreakdown
                    if (!classes.isNullOrEmpty()) {
                        item(key = "class-breakdown") {
                            ClassBreakdownSection(
                                classes = classes,
                                onSelectClass = { cls ->
                                    scope.launch {
                                        viewModel.openIncidentDrilldown(
                                            title = "Klasse ${cls.className}",
                                            subtitle = dateRangeLabel,
                                            classId = cls.classId.toString(),
                                            cardType = null,
                                        )
                                    }
                                },
                            )
                        }
                    }

                    // Schülerübersicht header + filter chips
                    item(key = "pupil-stats-header") {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
                                .padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "Schülerübersicht (${filteredPupils.size})",
                                    color = Color.White,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 14.sp,
                                )
                                if (filteredPupils.isNotEmpty()) {
                                    Text(
                                        "${visiblePupils.size} von ${filteredPupils.size} angezeigt",
                                        color = Color.White.copy(alpha = 0.6f),
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Medium,
                                    )
                                }
                            }
                            Row(
                                modifier = Modifier.horizontalScroll(rememberScrollState()),
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                PupilFilter.entries.forEach { filter ->
                                    val selected = pupilFilter == filter
                                    Row(
                                        modifier = Modifier
                                            .clip(CircleShape)
                                            .background(
                                                if (selected) Color(0xFF3B82F6) else Color.White.copy(alpha = 0.06f),
                                                CircleShape,
                                            )
                                            .clickable { viewModel.selectPupilFilter(filter) }
                                            .padding(horizontal = 10.dp, vertical = 5.dp),
                                    ) {
                                        Text(filter.label, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }
                            if (filteredPupils.isEmpty()) {
                                Text(
                                    "Keine Schüler*innen für diesen Filter.",
                                    color = Color.White.copy(alpha = 0.6f),
                                    fontSize = 12.sp,
                                )
                            }
                        }
                    }

                    // Virtualized pupil rows
                    items(visiblePupils, key = { "pupil-${it.id}" }) { pupil ->
                        PupilStatRowCard(
                            pupil = pupil,
                            onClick = { scope.launch { viewModel.openPupilProfile(pupil) } },
                        )
                    }

                    if (remainingPupils > 0) {
                        item(key = "pupil-stats-load-more") {
                            OutlinedButton(
                                onClick = { viewModel.loadMorePupils() },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, Color.White.copy(alpha = 0.2f)),
                            ) {
                                Text(
                                    "Mehr laden ($remainingPupils weitere)",
                                    color = Color.White,
                                    fontWeight = FontWeight.SemiBold,
                                    fontSize = 13.sp,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    uiState.incidentDrilldown?.let { sheetState ->
        ModalBottomSheet(
            onDismissRequest = { viewModel.closeIncidentDrilldown() },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = SmileSurfaceCard,
        ) {
            IncidentDrilldownSheetContent(
                state = sheetState,
                onRetry = { scope.launch { viewModel.retryIncidentDrilldown() } },
                onLoadMore = { scope.launch { viewModel.loadMoreIncidents() } },
                onDismiss = { viewModel.closeIncidentDrilldown() },
            )
        }
    }

    uiState.pupilProfileSheet?.let { sheetState ->
        ModalBottomSheet(
            onDismissRequest = { viewModel.closePupilProfile() },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = SmileSurfaceCard,
        ) {
            StatisticsPupilProfileSheetContent(
                state = sheetState,
                onRetry = { scope.launch { viewModel.retryPupilProfile() } },
                onDismiss = { viewModel.closePupilProfile() },
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KpiGrid(
    totals: CardsSummaryTotals,
    onSelectKpi: (Kpi) -> Unit,
) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        maxItemsInEachRow = 2,
    ) {
        listOf(
            Kpi("Gesamt", "Alle Einträge", null, totals.total, Color.White, Icons.Default.Numbers),
            Kpi("Grün", "Grüne Karten", "green", totals.green, Green, Icons.Default.Circle),
            Kpi("Gelb", "Gelbe Karten", "yellow", totals.yellow, Yellow, Icons.Default.Circle),
            Kpi("Rot", "Rote Karten", "red", totals.red, Red, Icons.Default.Circle),
            Kpi("Time-Out", "Time-Out", "timeout", totals.timeout, Orange, Icons.Default.Schedule),
            Kpi("Cool-Down", "Cool-Down", "cooldown", totals.cooldown, Cyan, Icons.Default.AcUnit),
        ).forEach { kpi ->
            Column(
                modifier = Modifier
                    .fillMaxWidth(0.48f)
                    .clip(RoundedCornerShape(16.dp))
                    .background(SmileSurfaceRow, RoundedCornerShape(16.dp))
                    .clickable { onSelectKpi(kpi) }
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(kpi.icon, contentDescription = null, tint = kpi.color, modifier = Modifier.size(14.dp))
                        Text(kpi.title, color = Color.White.copy(alpha = 0.65f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Icon(
                        Icons.Default.ChevronRight,
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.45f),
                        modifier = Modifier.size(16.dp),
                    )
                }
                Text(kpi.count.toString(), color = kpi.color, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold)
            }
        }
    }
}

private data class Kpi(
    val title: String,
    val drilldownTitle: String,
    val cardType: String?,
    val count: Int,
    val color: Color,
    val icon: androidx.compose.ui.graphics.vector.ImageVector,
)

@Composable
private fun DistributionCard(totals: CardsSummaryTotals) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Farbverteilung der Einträge", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
            Text("${totals.total} Einträge", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
        }
        ColorDistributionBar(totals.green, totals.yellow, totals.red, totals.timeout, totals.cooldown, height = 22.dp)
        val sum = maxOf(1, totals.total)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            LegendDot("Grün", totals.green, totals.green * 100 / sum, Green)
            LegendDot("Gelb", totals.yellow, totals.yellow * 100 / sum, Yellow)
            LegendDot("Rot", totals.red, totals.red * 100 / sum, Red)
            LegendDot("Time-Out", totals.timeout, totals.timeout * 100 / sum, Orange)
            LegendDot("Cool-Down", totals.cooldown, totals.cooldown * 100 / sum, Cyan)
        }
    }
}

@Composable
private fun LegendDot(label: String, count: Int, pct: Int, color: Color) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(7.dp).background(color, CircleShape))
        Text("$label: $count ($pct%)", color = Color.White.copy(alpha = 0.6f), fontSize = 11.sp)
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
    val maxCount = maxOf(1, days.maxOfOrNull { it.count } ?: 1)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Vorfälle nach Wochentag", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        days.forEach { item ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(item.dayName, color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp, modifier = Modifier.width(80.dp))
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(10.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.06f)),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(if (maxCount == 0) 0f else item.count.toFloat() / maxCount)
                            .clip(CircleShape)
                            .background(Orange),
                    )
                }
                Text(item.count.toString(), color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(28.dp))
            }
        }
    }
}

@Composable
private fun PeriodDistributionCard(periods: List<at.ac.mstelfs.smile.data.IncidentByPeriod>) {
    val maxCount = maxOf(1, periods.maxOfOrNull { it.count } ?: 1)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Vorfälle nach Unterrichtsstunde", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        periods.forEach { item ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.width(85.dp)) {
                    Text(item.label, color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp)
                    Text(item.time, color = Color.White.copy(alpha = 0.5f), fontSize = 9.sp)
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(10.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.06f)),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(if (maxCount == 0) 0f else item.count.toFloat() / maxCount)
                            .clip(CircleShape)
                            .background(Red.copy(alpha = 0.85f)),
                    )
                }
                Text(item.count.toString(), color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(28.dp))
            }
        }
    }
}

@Composable
private fun ClassBreakdownSection(
    classes: List<ClassBreakdownItem>,
    onSelectClass: (ClassBreakdownItem) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Klassenübersicht", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        classes.forEach { cls ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color.White.copy(alpha = 0.03f), RoundedCornerShape(12.dp))
                    .clickable { onSelectClass(cls) }
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Klasse ${cls.className}", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Text(" (${cls.pupilCount} Schüler*innen)", color = Color.White.copy(alpha = 0.6f), fontSize = 11.sp)
                    Spacer(Modifier.weight(1f))
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                        StatBadge(cls.green, Green)
                        StatBadge(cls.yellow, Yellow)
                        StatBadge(cls.red, Red)
                        StatBadge(cls.timeout, Orange)
                        StatBadge(cls.cooldown, Cyan)
                        Icon(
                            Icons.Default.ChevronRight,
                            contentDescription = null,
                            tint = Color.White.copy(alpha = 0.45f),
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
                ColorDistributionBar(cls.green, cls.yellow, cls.red, cls.timeout, cls.cooldown, height = 8.dp)
            }
        }
    }
}

@Composable
private fun PupilStatRowCard(
    pupil: PupilCardStat,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(SmileSurfaceRow, RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    pupil.fullName,
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    "· Klasse ${pupil.className}",
                    color = Color.White.copy(alpha = 0.55f),
                    fontSize = 11.sp,
                    maxLines = 1,
                )
            }
            ColorDistributionBar(
                pupil.green,
                pupil.yellow,
                pupil.red,
                pupil.timeout,
                pupil.cooldown,
                height = 7.dp,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                StatBadge(pupil.green, Green)
                StatBadge(pupil.yellow, Yellow)
                StatBadge(pupil.red, Red)
                StatBadge(pupil.timeout, Orange)
                StatBadge(pupil.cooldown, Cyan)
            }
        }
        Icon(
            Icons.Default.ChevronRight,
            contentDescription = null,
            tint = Color.White.copy(alpha = 0.5f),
            modifier = Modifier.size(18.dp),
        )
    }
}

@Composable
private fun IncidentDrilldownSheetContent(
    state: IncidentDrilldownState,
    onRetry: () -> Unit,
    onLoadMore: () -> Unit,
    onDismiss: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 18.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(state.title, color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Text(
                    buildString {
                        append(state.subtitle)
                        if (!state.isLoading && state.errorMessage == null) {
                            append(" · ${state.total} Einträge")
                        }
                    },
                    color = Color.White.copy(alpha = 0.6f),
                    fontSize = 12.sp,
                )
            }
            TextButton(onClick = onDismiss) {
                Text("Fertig", fontWeight = FontWeight.Bold)
            }
        }

        if (state.isLoading) {
            Box(
                modifier = Modifier.fillMaxWidth().padding(vertical = 32.dp),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator()
            }
        } else if (state.errorMessage != null && state.items.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SmileSurfaceRow, RoundedCornerShape(14.dp))
                    .padding(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171))
                Text(state.errorMessage, color = Color(0xFFF87171), fontSize = 13.sp, textAlign = TextAlign.Center)
                Button(onClick = onRetry) {
                    Text("Erneut laden", fontWeight = FontWeight.Bold)
                }
            }
        } else if (state.items.isEmpty()) {
            Text(
                "Keine Einträge im gewählten Zeitraum.",
                color = Color.White.copy(alpha = 0.65f),
                fontSize = 13.sp,
                modifier = Modifier.padding(vertical = 24.dp),
            )
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxWidth().height(420.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(bottom = 16.dp),
            ) {
                items(state.items, key = { "${it.source}:${it.id}" }) { item ->
                    IncidentDrilldownRow(item)
                }
                if (state.errorMessage != null) {
                    item(key = "drilldown-more-error") {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(Color(0xFFF87171).copy(alpha = 0.12f), RoundedCornerShape(10.dp))
                                .padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(state.errorMessage, color = Color(0xFFF87171), fontSize = 12.sp, modifier = Modifier.weight(1f))
                            TextButton(onClick = onLoadMore) {
                                Text("Erneut", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                            }
                        }
                    }
                }
                if (state.hasMore) {
                    item(key = "drilldown-load-more") {
                        OutlinedButton(
                            onClick = onLoadMore,
                            enabled = !state.isLoadingMore,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        ) {
                            if (state.isLoadingMore) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                                Spacer(Modifier.width(8.dp))
                            }
                            Text(
                                "Mehr laden (${(state.total - state.items.size).coerceAtLeast(0)} weitere)",
                                color = Color.White,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun IncidentDrilldownRow(item: StatisticsIncidentItem) {
    val accent = incidentTypeColor(item.type)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(12.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(9.dp).background(accent, CircleShape))
                Text(
                    incidentTypeLabel(item.type),
                    color = accent,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            Text(
                formatStatsTimestamp(item.timestamp),
                color = Color.White.copy(alpha = 0.5f),
                fontSize = 11.sp,
            )
        }
        Text(
            "${item.pupilName} · Klasse ${item.className}",
            color = Color.White,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
        )
        if (!item.tagLabel.isNullOrBlank()) {
            Text(
                item.tagLabel,
                color = accent,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .background(accent.copy(alpha = 0.16f), CircleShape)
                    .padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }
        if (!item.stageTitle.isNullOrBlank()) {
            Text(item.stageTitle, color = Color.White.copy(alpha = 0.85f), fontSize = 12.sp, fontWeight = FontWeight.Medium)
        }
        if (!item.note.isNullOrBlank() && item.note != item.tagLabel) {
            Text(item.note, color = Color.White.copy(alpha = 0.7f), fontSize = 12.sp)
        }
        val metaParts = buildList {
            item.teacherShort?.takeIf { it.isNotBlank() }?.let { add(it) }
            item.period?.let { add("$it. Std.") }
        }
        if (metaParts.isNotEmpty()) {
            Text(
                metaParts.joinToString(" · "),
                color = Color.White.copy(alpha = 0.45f),
                fontSize = 11.sp,
            )
        }
    }
}

@Composable
private fun StatisticsPupilProfileSheetContent(
    state: PupilProfileSheetState,
    onRetry: () -> Unit,
    onDismiss: () -> Unit,
) {
    val pupil = state.pupil
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 14.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(pupil.fullName, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)
                Text("Klasse ${pupil.className}", fontSize = 12.sp, color = Color.White.copy(alpha = 0.6f))
            }
            TextButton(onClick = onDismiss) {
                Text("Fertig", fontWeight = FontWeight.Bold)
            }
        }

        // Current period counts from statistics overview
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SmileSurfaceRow, RoundedCornerShape(14.dp))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("Einträge im gewählten Zeitraum (${pupil.total})", fontWeight = FontWeight.Bold, color = Color.White, fontSize = 13.sp)
            ColorDistributionBar(pupil.green, pupil.yellow, pupil.red, pupil.timeout, pupil.cooldown, height = 10.dp)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                LegendDot("Grün", pupil.green, if (pupil.total > 0) pupil.green * 100 / pupil.total else 0, Green)
                LegendDot("Gelb", pupil.yellow, if (pupil.total > 0) pupil.yellow * 100 / pupil.total else 0, Yellow)
                LegendDot("Rot", pupil.red, if (pupil.total > 0) pupil.red * 100 / pupil.total else 0, Red)
                LegendDot("Time-Out", pupil.timeout, if (pupil.total > 0) pupil.timeout * 100 / pupil.total else 0, Orange)
                LegendDot("Cool-Down", pupil.cooldown, if (pupil.total > 0) pupil.cooldown * 100 / pupil.total else 0, Cyan)
            }
        }

        if (state.isLoading) {
            Box(
                modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator()
            }
        } else if (state.errorMessage != null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SmileSurfaceRow, RoundedCornerShape(14.dp))
                    .padding(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171))
                Text(state.errorMessage, color = Color(0xFFF87171), fontSize = 13.sp, textAlign = TextAlign.Center)
                Button(onClick = onRetry) {
                    Text("Erneut laden", fontWeight = FontWeight.Bold)
                }
            }
        } else {
            state.profile?.let { profile ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(SmileSurfaceRow, RoundedCornerShape(14.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text("Verhaltensstufe & Gesamtzähler", fontWeight = FontWeight.Bold, color = Color.White, fontSize = 14.sp)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "Stufe ${profile.calculation.currentStage}: ${profile.calculation.stageInfo.title}",
                            color = Color.White,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            profile.pupil.currentRank,
                            color = Color(0xFF60A5FA),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier
                                .background(Color(0xFF3B82F6).copy(alpha = 0.2f), CircleShape)
                                .padding(horizontal = 8.dp, vertical = 3.dp),
                        )
                    }
                    Text("Verhaltensnote: ${profile.calculation.behaviorGrade}", color = Color.White.copy(alpha = 0.7f), fontSize = 12.sp)
                    if (profile.calculation.stageInfo.description.isNotBlank()) {
                        Text(profile.calculation.stageInfo.description, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        StatBadge(profile.calculation.stats.greenCount, Green)
                        StatBadge(profile.calculation.stats.yellowCount, Yellow)
                        StatBadge(profile.calculation.stats.redCount, Red)
                        StatBadge(profile.calculation.stats.timeoutCount, Orange)
                    }
                }

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(SmileSurfaceRow, RoundedCornerShape(14.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    val actions = profile.actions.orEmpty()
                    Text("Pädagogische Maßnahmen (${actions.size})", fontWeight = FontWeight.Bold, color = Color.White, fontSize = 14.sp)
                    if (actions.isEmpty()) {
                        Text("Noch keine pädagogischen Maßnahmen dokumentiert.", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                    } else {
                        actions.forEachIndexed { idx, action ->
                            if (idx > 0) {
                                HorizontalDivider(color = Color.White.copy(alpha = 0.08f))
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text("Stufe ${action.stageLevel}: ${action.stageTitle}", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                    Text(action.teacherShort ?: "", color = Color.White.copy(alpha = 0.5f), fontSize = 10.sp)
                                }
                                if (!action.notes.isNullOrBlank()) {
                                    Text(action.notes, color = Color.White.copy(alpha = 0.65f), fontSize = 12.sp)
                                }
                                (action.actionDate ?: action.createdAt)?.let {
                                    Text(formatStatsTimestamp(it), color = Color.White.copy(alpha = 0.45f), fontSize = 10.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun StatBadge(count: Int, color: Color) {
    Text(
        count.toString(),
        color = if (count > 0) color else Color.White.copy(alpha = 0.4f),
        fontSize = 10.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier
            .background(if (count > 0) color.copy(alpha = 0.2f) else Color.White.copy(alpha = 0.03f), RoundedCornerShape(5.dp))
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
    val total = green + yellow + red + timeout + cooldown
    val segments = listOf(
        Green to green,
        Yellow to yellow,
        Red to red,
        Orange to timeout,
        Cyan to cooldown,
    )
    Row(
        modifier = modifier
            .height(height)
            .clip(CircleShape)
            .background(if (total == 0) Color.White.copy(alpha = 0.06f) else Color.Transparent),
        horizontalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        if (total == 0) {
            Box(Modifier.weight(1f).fillMaxSize().background(Color.White.copy(alpha = 0.06f)))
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
