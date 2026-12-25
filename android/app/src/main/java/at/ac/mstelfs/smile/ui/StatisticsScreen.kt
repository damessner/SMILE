@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package at.ac.mstelfs.smile.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.Numbers
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import at.ac.mstelfs.smile.data.CardsSummary
import at.ac.mstelfs.smile.data.CardsSummaryTotals
import at.ac.mstelfs.smile.data.ClassBreakdownItem
import at.ac.mstelfs.smile.data.IncidentByDayOfWeek
import at.ac.mstelfs.smile.data.IncidentByPeriod
import at.ac.mstelfs.smile.data.PupilBehaviorProfile
import at.ac.mstelfs.smile.data.PupilCardStat
import at.ac.mstelfs.smile.data.StatisticsIncidentItem
import at.ac.mstelfs.smile.data.TagBreakdownItem
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import kotlinx.coroutines.launch
import java.io.File
import java.nio.charset.StandardCharsets
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters

// Dark-mode bottom-sheet tokens aligned with approved Stitch mockup
private val DrilldownSheetSurface = Color(0xFF1B1F2B)
private val DrilldownCardSurface = Color(0xFF252A36)
private val DrilldownPillSurface = Color(0xFF171B27)
private val DrilldownInputSurface = Color(0xFF090E19)
private val DrilldownOutline = Color(0xFF434655)
private val DrilldownOnSurface = Color(0xFFDEE2F2)
private val DrilldownMuted = Color(0xFFC3C6D7)
private val DrilldownSubtle = Color(0xFF8D90A0)
private val DrilldownPrimary = Color(0xFFB4C5FF)
private val DrilldownPrimaryContainer = Color(0xFF2563EB)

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
    val view = LocalView.current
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

    val selectedClassLabel = if (selectedClassId == "all") {
        "Alle Klassen (Schulweit)"
    } else {
        stats?.classes?.firstOrNull { it.id.toString() == selectedClassId }?.let { "Klasse ${it.name}" } ?: "Alle Klassen"
    }

    val activeDateLabel = if (datePreset == StatsDatePreset.Custom) {
        "${customStartDate.format(displayDateFormatter)} – ${customEndDate.format(displayDateFormatter)}"
    } else {
        datePreset.label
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
                            .background(Color(0xFF3B82F6).copy(alpha = 0.22f))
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
                            .background(if (isSelected) Color(0xFF3B82F6).copy(alpha = 0.28f) else SmileSurfaceRow)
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

        errorMessage?.let { error ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFFF87171).copy(alpha = 0.12f))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171), modifier = Modifier.size(16.dp))
                Text(error, color = Color(0xFFF87171), fontSize = 12.sp, modifier = Modifier.weight(1f))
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
                        Text("Statistik wird geladen…", color = Color.White.copy(alpha = 0.7f), fontSize = 13.sp, modifier = Modifier.padding(top = 20.dp))
                    }
                }
            } else {
                val totals = stats?.cardsSummary?.totals
                val tagBreakdown = stats?.tagBreakdown.orEmpty()
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                ) {
                    if (totals != null) {
                        item {
                            KpiGrid(
                                totals = totals,
                                onSelectKpi = { title, cardType ->
                                    Haptics.run { view.impact() }
                                    viewModel.openDrilldown(
                                        StatisticsDrilldownFilter(
                                            title = title,
                                            contextChipLabel = title,
                                            cardType = cardType,
                                        ),
                                    )
                                },
                            )
                        }
                        item { DistributionCard(totals) }
                        if (tagBreakdown.isNotEmpty()) {
                            item {
                                TagBreakdownSection(
                                    tags = tagBreakdown,
                                    onSelectTag = { tag ->
                                        Haptics.run { view.impact() }
                                        viewModel.openDrilldown(
                                            StatisticsDrilldownFilter(
                                                title = tag.label,
                                                contextChipLabel = tag.label,
                                                tagId = tag.tagId,
                                                tagLabel = tag.label,
                                            ),
                                        )
                                    },
                                )
                            }
                        }
                        stats?.cardsSummary?.let { summary ->
                            item {
                                TemporalSection(
                                    summary = summary,
                                    onSelectWeekday = { item ->
                                        Haptics.run { view.impact() }
                                        val fullDay = WEEKDAY_FULL_MAP[item.day] ?: item.dayName
                                        viewModel.openDrilldown(
                                            StatisticsDrilldownFilter(
                                                title = fullDay,
                                                contextChipLabel = "$fullDay (${item.dayName})",
                                                weekday = item.day,
                                            ),
                                        )
                                    },
                                    onSelectPeriod = { item ->
                                        Haptics.run { view.impact() }
                                        viewModel.openDrilldown(
                                            StatisticsDrilldownFilter(
                                                title = item.label,
                                                contextChipLabel = "${item.label} (${item.time})",
                                                period = item.period,
                                            ),
                                        )
                                    },
                                )
                            }
                        }
                    }
                    val classes = stats?.classBreakdown
                    if (!classes.isNullOrEmpty()) {
                        item {
                            ClassBreakdownSection(
                                classes = classes,
                                onSelectClass = { cls ->
                                    Haptics.run { view.impact() }
                                    viewModel.openDrilldown(
                                        StatisticsDrilldownFilter(
                                            title = "Klasse ${cls.className}",
                                            contextChipLabel = "Klasse ${cls.className}",
                                            classIdOverride = cls.classId.toString(),
                                            classNameOverride = "Klasse ${cls.className}",
                                        ),
                                    )
                                },
                            )
                        }
                    }
                    item {
                        PupilStatsSection(
                            filteredPupils = filteredPupils,
                            pupilFilter = pupilFilter,
                            onFilterChange = { viewModel.selectPupilFilter(it) },
                            onSelectPupil = { pupil ->
                                Haptics.run { view.impact() }
                                viewModel.openPupilProfile(
                                    pupilId = pupil.id,
                                    fallbackName = pupil.fullName,
                                    fallbackClassName = pupil.className,
                                )
                            },
                        )
                    }
                }
            }
        }
    }

    val activeDrilldown = uiState.drilldownFilter
    if (activeDrilldown != null) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { viewModel.closeDrilldown() },
            sheetState = sheetState,
            containerColor = DrilldownSheetSurface,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
            dragHandle = {
                Box(
                    modifier = Modifier
                        .padding(top = 10.dp, bottom = 4.dp)
                        .width(36.dp)
                        .height(4.dp)
                        .clip(CircleShape)
                        .background(DrilldownSubtle.copy(alpha = 0.45f)),
                )
            },
        ) {
            StatisticsDrilldownSheetContent(
                filter = activeDrilldown,
                datePresetLabel = activeDateLabel,
                selectedClassLabel = if (selectedClassId == "all") null else selectedClassLabel,
                items = uiState.drilldownItems,
                total = uiState.drilldownTotal,
                hasMore = uiState.drilldownHasMore,
                isLoading = uiState.drilldownLoading,
                isLoadingMore = uiState.drilldownLoadingMore,
                errorMessage = uiState.drilldownError,
                searchQuery = uiState.drilldownSearchQuery,
                isExporting = uiState.drilldownExporting,
                exportNotice = uiState.drilldownExportNotice,
                exportError = uiState.drilldownExportError,
                onSearchChange = { viewModel.updateDrilldownSearchQuery(it) },
                onRetry = { viewModel.retryDrilldown() },
                onLoadMore = { viewModel.loadMoreDrilldown() },
                onShareCsv = {
                    Haptics.run { view.impact() }
                    viewModel.exportDrilldownCsv { result ->
                        shareCsvFile(context, result.fileName, result.content)
                    }
                },
                onSelectIncident = { incident ->
                    Haptics.run { view.impact() }
                    viewModel.openPupilProfile(
                        pupilId = incident.pupilId,
                        fallbackName = incident.pupilName,
                        fallbackClassName = incident.className,
                    )
                },
                onClose = { viewModel.closeDrilldown() },
            )
        }
    }

    if (uiState.selectedPupilId != null) {
        val profileSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { viewModel.closePupilProfile() },
            sheetState = profileSheetState,
            containerColor = DrilldownSheetSurface,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
            dragHandle = {
                Box(
                    modifier = Modifier
                        .padding(top = 10.dp, bottom = 4.dp)
                        .width(36.dp)
                        .height(4.dp)
                        .clip(CircleShape)
                        .background(DrilldownSubtle.copy(alpha = 0.45f)),
                )
            },
        ) {
            PupilBehaviorProfileSheetContent(
                fallbackName = uiState.selectedPupilFallbackName,
                fallbackClassName = uiState.selectedPupilFallbackClassName,
                profile = uiState.pupilProfile,
                isLoading = uiState.pupilProfileLoading,
                errorMessage = uiState.pupilProfileError,
                onRetry = { viewModel.retryPupilProfile() },
                onClose = { viewModel.closePupilProfile() },
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KpiGrid(
    totals: CardsSummaryTotals,
    onSelectKpi: (title: String, cardType: String?) -> Unit,
) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        maxItemsInEachRow = 2,
    ) {
        listOf(
            Kpi("Gesamt", null, totals.total, Color.White, Icons.Default.Numbers),
            Kpi("Grün", "green", totals.green, Green, Icons.Default.Circle),
            Kpi("Gelb", "yellow", totals.yellow, Yellow, Icons.Default.Circle),
            Kpi("Rot", "red", totals.red, Red, Icons.Default.Circle),
            Kpi("Time-Out", "timeout", totals.timeout, Orange, Icons.Default.Schedule),
            Kpi("Cool-Down", "cooldown", totals.cooldown, Cyan, Icons.Default.AcUnit),
        ).forEach { kpi ->
            Column(
                modifier = Modifier
                    .fillMaxWidth(0.48f)
                    .clip(RoundedCornerShape(16.dp))
                    .background(SmileSurfaceRow)
                    .border(1.dp, kpi.color.copy(alpha = 0.2f), RoundedCornerShape(16.dp))
                    .clickable { onSelectKpi(kpi.title, kpi.cardType) }
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(kpi.icon, contentDescription = null, tint = kpi.color, modifier = Modifier.size(14.dp))
                        Text(kpi.title, color = Color.White.copy(alpha = 0.65f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Icon(
                        Icons.Default.ChevronRight,
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.35f),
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
    val cardType: String?,
    val count: Int,
    val color: Color,
    val icon: ImageVector,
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
private fun TagBreakdownSection(
    tags: List<TagBreakdownItem>,
    onSelectTag: (TagBreakdownItem) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Häufigste Tags", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            tags.take(12).forEach { tag ->
                val accent = incidentTypeColor(tag.targetType)
                Row(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(DrilldownSheetSurface)
                        .border(1.dp, DrilldownOutline.copy(alpha = 0.5f), CircleShape)
                        .clickable { onSelectTag(tag) }
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .background(accent, CircleShape),
                    )
                    Text(
                        "${tag.label} · ${tag.count}",
                        color = DrilldownOnSurface,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    Icon(
                        Icons.Default.ChevronRight,
                        contentDescription = null,
                        tint = DrilldownSubtle,
                        modifier = Modifier.size(14.dp),
                    )
                }
            }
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
private fun TemporalSection(
    summary: CardsSummary,
    onSelectWeekday: (IncidentByDayOfWeek) -> Unit,
    onSelectPeriod: (IncidentByPeriod) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        DayDistributionCard(summary.incidentsByDayOfWeek, onSelectWeekday)
        PeriodDistributionCard(summary.incidentsByPeriod, onSelectPeriod)
    }
}

@Composable
private fun DayDistributionCard(
    days: List<IncidentByDayOfWeek>,
    onSelectWeekday: (IncidentByDayOfWeek) -> Unit,
) {
    val maxCount = maxOf(1, days.maxOfOrNull { it.count } ?: 1)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("Vorfälle nach Wochentag", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        Spacer(Modifier.height(2.dp))
        days.forEach { item ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable { onSelectWeekday(item) }
                    .padding(vertical = 6.dp, horizontal = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(item.dayName, color = Color.White.copy(alpha = 0.85f), fontSize = 12.sp, fontWeight = FontWeight.Medium, modifier = Modifier.width(68.dp))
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
                Text(item.count.toString(), color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(26.dp))
                Icon(
                    Icons.Default.ChevronRight,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.35f),
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

@Composable
private fun PeriodDistributionCard(
    periods: List<IncidentByPeriod>,
    onSelectPeriod: (IncidentByPeriod) -> Unit,
) {
    val maxCount = maxOf(1, periods.maxOfOrNull { it.count } ?: 1)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("Vorfälle nach Unterrichtsstunde", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        Spacer(Modifier.height(2.dp))
        periods.forEach { item ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable { onSelectPeriod(item) }
                    .padding(vertical = 6.dp, horizontal = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.width(78.dp)) {
                    Text(item.label, color = Color.White.copy(alpha = 0.85f), fontSize = 12.sp, fontWeight = FontWeight.Medium)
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
                Text(item.count.toString(), color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.width(26.dp))
                Icon(
                    Icons.Default.ChevronRight,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.35f),
                    modifier = Modifier.size(16.dp),
                )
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
                    .background(Color.White.copy(alpha = 0.03f))
                    .clickable { onSelectClass(cls) }
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Klasse ${cls.className}", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Text(" (${cls.pupilCount})", color = Color.White.copy(alpha = 0.6f), fontSize = 11.sp)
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
                            tint = Color.White.copy(alpha = 0.35f),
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
private fun PupilStatsSection(
    filteredPupils: List<PupilCardStat>,
    pupilFilter: PupilFilter,
    onFilterChange: (PupilFilter) -> Unit,
    onSelectPupil: (PupilCardStat) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Schülerübersicht (${filteredPupils.size})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            PupilFilter.entries.forEach { filter ->
                Row(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(if (pupilFilter == filter) Color(0xFF3B82F6) else Color.White.copy(alpha = 0.06f))
                        .clickable { onFilterChange(filter) }
                        .padding(horizontal = 10.dp, vertical = 5.dp),
                ) {
                    Text(filter.label, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
        filteredPupils.take(100).forEach { pupil ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable { onSelectPupil(pupil) }
                    .padding(vertical = 6.dp, horizontal = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(pupil.fullName, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("Klasse ${pupil.className}", color = Color.White.copy(alpha = 0.5f), fontSize = 10.sp)
                }
                ColorDistributionBar(pupil.green, pupil.yellow, pupil.red, pupil.timeout, pupil.cooldown, height = 8.dp, modifier = Modifier.width(68.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
                    StatBadge(pupil.green, Green)
                    StatBadge(pupil.yellow, Yellow)
                    StatBadge(pupil.red, Red)
                    StatBadge(pupil.timeout, Orange)
                    StatBadge(pupil.cooldown, Cyan)
                }
                Icon(
                    Icons.Default.ChevronRight,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.35f),
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

@Composable
private fun StatisticsDrilldownSheetContent(
    filter: StatisticsDrilldownFilter,
    datePresetLabel: String,
    selectedClassLabel: String?,
    items: List<StatisticsIncidentItem>,
    total: Int,
    hasMore: Boolean,
    isLoading: Boolean,
    isLoadingMore: Boolean,
    errorMessage: String?,
    searchQuery: String,
    isExporting: Boolean,
    exportNotice: String?,
    exportError: String?,
    onSearchChange: (String) -> Unit,
    onRetry: () -> Unit,
    onLoadMore: () -> Unit,
    onShareCsv: () -> Unit,
    onSelectIncident: (StatisticsIncidentItem) -> Unit,
    onClose: () -> Unit,
) {
    val canExport = !isExporting && !isLoading && total > 0

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 360.dp, max = 660.dp)
            .padding(bottom = 16.dp),
    ) {
        // Sheet Header Row
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = "Vorfälle · ${filter.title}",
                    color = DrilldownOnSurface,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                Text(
                    text = total.toString(),
                    color = DrilldownOnSurface,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .background(Color(0xFF303541), CircleShape)
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
            Spacer(Modifier.width(8.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Surface(
                    onClick = onShareCsv,
                    enabled = canExport,
                    shape = CircleShape,
                    color = DrilldownPrimaryContainer.copy(alpha = if (canExport) 0.22f else 0.10f),
                    border = BorderStroke(1.dp, DrilldownPrimary.copy(alpha = if (canExport) 0.3f else 0.12f)),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (isExporting) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(14.dp),
                                strokeWidth = 2.dp,
                                color = DrilldownPrimary,
                            )
                        } else {
                            Icon(
                                Icons.Default.Share,
                                contentDescription = null,
                                tint = DrilldownPrimary.copy(alpha = if (canExport) 1f else 0.45f),
                                modifier = Modifier.size(14.dp),
                            )
                        }
                        Text(
                            text = "CSV teilen",
                            color = DrilldownPrimary.copy(alpha = if (canExport) 1f else 0.45f),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
                IconButton(
                    onClick = onClose,
                    modifier = Modifier
                        .size(32.dp)
                        .background(DrilldownCardSurface, CircleShape),
                ) {
                    Icon(
                        Icons.Default.Close,
                        contentDescription = "Schließen",
                        tint = DrilldownMuted,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }

        // Active Filter Context Chips Row
        val contextChips = buildList {
            add(datePresetLabel)
            val classChip = filter.classNameOverride ?: selectedClassLabel
            if (!classChip.isNullOrBlank()) add(classChip)
            filter.contextChipLabel?.takeIf { it.isNotBlank() && it != classChip }?.let { add(it) }
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            contextChips.forEach { chip ->
                Text(
                    text = chip,
                    color = DrilldownMuted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier
                        .background(DrilldownPillSurface, CircleShape)
                        .border(1.dp, DrilldownOutline.copy(alpha = 0.5f), CircleShape)
                        .padding(horizontal = 10.dp, vertical = 5.dp),
                )
            }
        }

        // Export notice / error banners
        exportNotice?.let { notice ->
            Text(
                text = notice,
                color = Yellow,
                fontSize = 12.sp,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
                    .background(Yellow.copy(alpha = 0.12f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            )
        }
        exportError?.let { err ->
            Text(
                text = err,
                color = Color(0xFFFFB4AB),
                fontSize = 12.sp,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
                    .background(Color(0xFF93000A).copy(alpha = 0.45f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            )
        }

        // Search Bar
        OutlinedTextField(
            value = searchQuery,
            onValueChange = onSearchChange,
            placeholder = { Text("Schüler*in, Tag oder Notiz suchen…", color = DrilldownSubtle, fontSize = 13.sp) },
            leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = DrilldownSubtle, modifier = Modifier.size(18.dp)) },
            trailingIcon = {
                if (searchQuery.isNotEmpty()) {
                    IconButton(onClick = { onSearchChange("") }) {
                        Icon(Icons.Default.Close, contentDescription = "Suche leeren", tint = DrilldownSubtle, modifier = Modifier.size(16.dp))
                    }
                }
            },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            shape = RoundedCornerShape(12.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = DrilldownInputSurface,
                unfocusedContainerColor = DrilldownInputSurface,
                focusedBorderColor = DrilldownPrimaryContainer,
                unfocusedBorderColor = DrilldownOutline.copy(alpha = 0.5f),
                focusedTextColor = DrilldownOnSurface,
                unfocusedTextColor = DrilldownOnSurface,
            ),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 6.dp),
        )

        // Content List / States
        when {
            isLoading && items.isEmpty() -> {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        CircularProgressIndicator(color = DrilldownPrimary)
                        Text("Vorfälle werden geladen…", color = DrilldownMuted, fontSize = 13.sp)
                    }
                }
            }
            errorMessage != null && items.isEmpty() -> {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .padding(24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFFFB4AB), modifier = Modifier.size(28.dp))
                        Text(errorMessage, color = DrilldownOnSurface, fontSize = 13.sp)
                        OutlinedButton(onClick = onRetry) {
                            Text("Erneut versuchen", color = DrilldownPrimary, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
            items.isEmpty() -> {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .padding(24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = if (searchQuery.isNotBlank()) {
                            "Keine Vorfälle für „$searchQuery“ gefunden."
                        } else {
                            "Keine passenden Vorfälle im gewählten Zeitraum."
                        },
                        color = DrilldownMuted,
                        fontSize = 13.sp,
                    )
                }
            }
            else -> {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (errorMessage != null) {
                        item(key = "inline-error") {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(Color(0xFF93000A).copy(alpha = 0.4f), RoundedCornerShape(12.dp))
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(errorMessage, color = Color(0xFFFFB4AB), fontSize = 12.sp, modifier = Modifier.weight(1f))
                                TextButton(onClick = onRetry) {
                                    Text("Erneut", color = DrilldownPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }

                    items(items, key = { it.compositeKey }) { incident ->
                        DrilldownIncidentCard(
                            item = incident,
                            onClick = { onSelectIncident(incident) },
                        )
                    }

                    if (hasMore) {
                        item(key = "load-more-footer") {
                            Surface(
                                onClick = onLoadMore,
                                enabled = !isLoadingMore,
                                shape = CircleShape,
                                color = DrilldownPillSurface,
                                border = BorderStroke(1.dp, DrilldownOutline.copy(alpha = 0.6f)),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(top = 4.dp),
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = 12.dp),
                                    horizontalArrangement = Arrangement.Center,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (isLoadingMore) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(16.dp),
                                            strokeWidth = 2.dp,
                                            color = DrilldownPrimary,
                                        )
                                        Spacer(Modifier.width(8.dp))
                                    }
                                    Text(
                                        text = "Mehr laden (${items.size} von $total)",
                                        color = DrilldownOnSurface,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DrilldownIncidentCard(
    item: StatisticsIncidentItem,
    onClick: () -> Unit,
) {
    val typeColor = incidentTypeColor(item.type)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(DrilldownCardSurface)
            .border(1.dp, DrilldownOutline.copy(alpha = 0.35f), RoundedCornerShape(16.dp))
            .clickable(onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "${item.pupilName} · Klasse ${item.className}",
                    color = DrilldownOnSurface,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = incidentTypeLabel(item.type),
                    color = typeColor,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .background(typeColor.copy(alpha = 0.22f), CircleShape)
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                val tagLabel = item.tagLabel?.takeIf { it.isNotBlank() }
                if (tagLabel != null) {
                    Text(
                        text = tagLabel,
                        color = DrilldownMuted,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier
                            .background(Color(0xFF303541), CircleShape)
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                    )
                }
                Text(
                    text = formatIncidentRowTimestamp(item.timestamp, item.weekday, item.period),
                    color = DrilldownSubtle,
                    fontSize = 12.sp,
                )
                val teacher = item.teacherShort?.takeIf { it.isNotBlank() }
                if (teacher != null) {
                    Text(
                        text = "· $teacher",
                        color = DrilldownMuted,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }

            val noteText = item.note?.trim()?.takeIf { it.isNotEmpty() }
            if (noteText != null) {
                Text(
                    text = noteText,
                    color = DrilldownMuted,
                    fontSize = 13.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Icon(
            Icons.Default.ChevronRight,
            contentDescription = "Verhaltensprofil öffnen",
            tint = DrilldownSubtle,
            modifier = Modifier.size(20.dp),
        )
    }
}

@Composable
private fun PupilBehaviorProfileSheetContent(
    fallbackName: String?,
    fallbackClassName: String?,
    profile: PupilBehaviorProfile?,
    isLoading: Boolean,
    errorMessage: String?,
    onRetry: () -> Unit,
    onClose: () -> Unit,
) {
    val displayName = profile?.pupil?.fullName ?: fallbackName ?: "Verhaltensprofil"
    val displayClass = profile?.pupil?.className ?: fallbackClassName

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 260.dp, max = 600.dp)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = displayName,
                    color = DrilldownOnSurface,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (!displayClass.isNullOrBlank()) {
                    Text(
                        text = "Klasse $displayClass",
                        color = DrilldownMuted,
                        fontSize = 12.sp,
                    )
                }
            }
            IconButton(
                onClick = onClose,
                modifier = Modifier
                    .size(32.dp)
                    .background(DrilldownCardSurface, CircleShape),
            ) {
                Icon(Icons.Default.Close, contentDescription = "Schließen", tint = DrilldownMuted, modifier = Modifier.size(18.dp))
            }
        }

        when {
            isLoading && profile == null -> {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 36.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        CircularProgressIndicator(color = DrilldownPrimary)
                        Text("Verhaltensprofil wird geladen…", color = DrilldownMuted, fontSize = 13.sp)
                    }
                }
            }
            errorMessage != null && profile == null -> {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFFFB4AB), modifier = Modifier.size(28.dp))
                    Text(errorMessage, color = DrilldownOnSurface, fontSize = 13.sp)
                    OutlinedButton(onClick = onRetry) {
                        Text("Erneut versuchen", color = DrilldownPrimary, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            profile != null -> {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(DrilldownCardSurface, RoundedCornerShape(16.dp))
                        .border(1.dp, DrilldownOutline.copy(alpha = 0.35f), RoundedCornerShape(16.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "Stufe ${profile.calculation.currentStage}: ${profile.calculation.stageInfo.title}",
                            color = DrilldownOnSurface,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.weight(1f),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = profile.pupil.currentRank,
                            color = DrilldownPrimary,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier
                                .background(DrilldownPrimaryContainer.copy(alpha = 0.25f), CircleShape)
                                .padding(horizontal = 10.dp, vertical = 3.dp),
                        )
                    }
                    Text(
                        text = "Verhaltensnote: ${profile.calculation.behaviorGrade}",
                        color = DrilldownMuted,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    if (profile.calculation.stageInfo.description.isNotBlank()) {
                        Text(
                            text = profile.calculation.stageInfo.description,
                            color = DrilldownSubtle,
                            fontSize = 12.sp,
                        )
                    }
                    HorizontalDivider(color = DrilldownOutline.copy(alpha = 0.3f))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        ProfileStatChip("Grün", profile.calculation.stats.greenCount, Green)
                        ProfileStatChip("Gelb", profile.calculation.stats.yellowCount, Yellow)
                        ProfileStatChip("Rot", profile.calculation.stats.redCount, Red)
                        ProfileStatChip("Time-Out", profile.calculation.stats.timeoutCount, Orange)
                    }
                }

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(DrilldownCardSurface, RoundedCornerShape(16.dp))
                        .border(1.dp, DrilldownOutline.copy(alpha = 0.35f), RoundedCornerShape(16.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = "Pädagogische Maßnahmen",
                        color = DrilldownOnSurface,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    val actions = profile.actions.orEmpty()
                    if (actions.isEmpty()) {
                        Text(
                            text = "Noch keine pädagogischen Maßnahmen dokumentiert.",
                            color = DrilldownMuted,
                            fontSize = 12.sp,
                        )
                    } else {
                        actions.forEachIndexed { idx, action ->
                            if (idx > 0) {
                                HorizontalDivider(color = DrilldownOutline.copy(alpha = 0.3f))
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        text = "Stufe ${action.stageLevel}: ${action.stageTitle}",
                                        color = DrilldownOnSurface,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                    Text(
                                        text = action.teacherShort.orEmpty(),
                                        color = DrilldownSubtle,
                                        fontSize = 11.sp,
                                    )
                                }
                                if (!action.notes.isNullOrBlank()) {
                                    Text(action.notes, color = DrilldownMuted, fontSize = 12.sp)
                                }
                                (action.actionDate ?: action.createdAt)?.let { dateStr ->
                                    Text(formatIso(dateStr), color = DrilldownSubtle, fontSize = 11.sp)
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
private fun ProfileStatChip(label: String, count: Int, color: Color) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .background(color.copy(alpha = 0.14f), RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        Text(count.toString(), color = color, fontSize = 16.sp, fontWeight = FontWeight.Bold)
        Text(label, color = DrilldownMuted, fontSize = 10.sp)
    }
}

private fun incidentTypeColor(type: String): Color = when (type) {
    "green" -> Green
    "yellow" -> Yellow
    "red" -> Red
    "timeout" -> Orange
    "cooldown" -> Cyan
    "stage_action" -> DrilldownPrimary
    else -> DrilldownMuted
}

private fun shareCsvFile(context: Context, fileName: String, content: String) {
    val exportsDir = File(context.cacheDir, "exports").apply { mkdirs() }
    val outFile = File(exportsDir, fileName)
    outFile.writeText(content, StandardCharsets.UTF_8)
    val uri = FileProvider.getUriForFile(
        context,
        "${context.packageName}.fileprovider",
        outFile,
    )
    val shareIntent = Intent(Intent.ACTION_SEND).apply {
        type = "text/csv"
        putExtra(Intent.EXTRA_STREAM, uri)
        putExtra(Intent.EXTRA_SUBJECT, fileName)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(shareIntent, "CSV teilen").apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    context.startActivity(chooser)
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
