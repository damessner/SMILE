package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.StatisticsIncidentItem
import java.text.NumberFormat
import java.time.format.DateTimeFormatter
import java.util.Locale

internal const val INCIDENT_CSV_PAGE_LIMIT = 200
internal const val INCIDENT_CSV_MAX_ROWS = 2000

private val FORMULA_PREFIX_REGEX = Regex("^[=+\\-@\\t\\r]")
private val DE_AT_LOCALE: Locale = Locale("de", "AT")
private val CSV_TIMESTAMP_FMT: DateTimeFormatter =
    DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm", DE_AT_LOCALE)
private val CARD_TIMESTAMP_FMT: DateTimeFormatter =
    DateTimeFormatter.ofPattern("EE, HH:mm", DE_AT_LOCALE)

private val WEEKDAY_SHORT_MAP = mapOf(
    1 to "Mo",
    2 to "Di",
    3 to "Mi",
    4 to "Do",
    5 to "Fr",
)

internal val WEEKDAY_FULL_MAP = mapOf(
    1 to "Montag",
    2 to "Dienstag",
    3 to "Mittwoch",
    4 to "Donnerstag",
    5 to "Freitag",
)

internal fun incidentTypeLabel(type: String): String = when (type) {
    "green" -> "Grün"
    "yellow" -> "Gelb"
    "red" -> "Rot"
    "timeout" -> "Time-Out"
    "cooldown" -> "Cool-Down"
    "stage_action" -> "Maßnahme"
    else -> type
}

internal fun formatIncidentCsvTimestamp(iso: String): String {
    val instant = parseIso(iso) ?: return iso
    return instant.atZone(VIENNA_ZONE).format(CSV_TIMESTAMP_FMT)
}

internal fun formatIncidentRowTimestamp(iso: String, weekday: Int?, period: Int?): String {
    val instant = parseIso(iso)
    val timePart = if (instant != null) {
        val formatted = instant.atZone(VIENNA_ZONE).format(CARD_TIMESTAMP_FMT)
        // Normalize trailing dots in Austrian weekday abbreviations ("Di., 10:15" -> "Di, 10:15")
        formatted.replace(".,", ",")
    } else {
        iso.take(16)
    }
    val dayShort = weekday?.let { WEEKDAY_SHORT_MAP[it] }
    val resolvedTime = if (dayShort != null && !timePart.startsWith(dayShort)) {
        val hhmm = instant?.atZone(VIENNA_ZONE)
            ?.format(DateTimeFormatter.ofPattern("HH:mm", DE_AT_LOCALE))
            ?: timePart
        "$dayShort, $hhmm"
    } else {
        timePart
    }
    return if (period != null) "$resolvedTime · $period. Std" else resolvedTime
}

/**
 * Escapes a CSV cell using RFC-4180 quoting and neutralizes spreadsheet formula injection
 * (`=`, `+`, `-`, `@`, `\t`, `\r` at start or after leading whitespace), matching SMILE Web.
 */
internal fun escapeCsvCell(value: String?): String {
    if (value == null) return "\"\""
    val needsPrefix = FORMULA_PREFIX_REGEX.containsMatchIn(value) ||
        FORMULA_PREFIX_REGEX.containsMatchIn(value.trimStart())
    val safe = if (needsPrefix) "'$value" else value
    return "\"${safe.replace("\"", "\"\"")}\""
}

/**
 * Builds an RFC-4180 CSV string prefixed with a UTF-8 BOM (`\uFEFF`), semicolon delimiter,
 * and CRLF (`\r\n`) row separators matching `SchoolStatistics.tsx`.
 */
internal fun buildStatisticsIncidentsCsv(items: List<StatisticsIncidentItem>): String {
    val header = listOf(
        "Datum",
        "Typ",
        "Schüler",
        "Klasse",
        "Lehrkraft",
        "Tag",
        "Notiz",
        "Wochentag",
        "Stunde",
    )
    val lines = buildList(items.size + 1) {
        add(header.joinToString(";") { escapeCsvCell(it) })
        items.forEach { item ->
            val row = listOf(
                formatIncidentCsvTimestamp(item.timestamp),
                incidentTypeLabel(item.type),
                item.pupilName,
                item.className,
                item.teacherShort.orEmpty(),
                item.tagLabel.orEmpty(),
                item.note.orEmpty(),
                item.weekday?.let { WEEKDAY_SHORT_MAP[it] ?: it.toString() }.orEmpty(),
                item.period?.let { "$it. Stunde" }.orEmpty(),
            )
            add(row.joinToString(";") { escapeCsvCell(it) })
        }
    }
    return "\uFEFF" + lines.joinToString("\r\n")
}

internal fun buildStatisticsCsvFilename(
    classId: String,
    cardType: String?,
    weekday: Int?,
    period: Int?,
    tagId: String?,
    startDate: String?,
    endDate: String?,
): String {
    val filterParts = buildList {
        if (!cardType.isNullOrBlank()) add(sanitizeFilenameSegment(cardType))
        if (weekday != null) add("tag$weekday")
        if (period != null) add("std$period")
        if (!tagId.isNullOrBlank()) add("tag-${sanitizeFilenameSegment(tagId)}")
    }
    val filterSuffix = if (filterParts.isNotEmpty()) "_${filterParts.joinToString("_")}" else ""
    val rangeSuffix = when {
        !startDate.isNullOrBlank() && !endDate.isNullOrBlank() -> "_${startDate}_${endDate}"
        !startDate.isNullOrBlank() -> "_ab_$startDate"
        !endDate.isNullOrBlank() -> "_bis_$endDate"
        else -> ""
    }
    return "schulstatistik_vorfaelle_${sanitizeFilenameSegment(classId)}$filterSuffix$rangeSuffix.csv"
}

internal fun formatCsvTruncationNotice(totalReported: Int, maxRows: Int = INCIDENT_CSV_MAX_ROWS): String {
    val fmt = NumberFormat.getIntegerInstance(DE_AT_LOCALE)
    val capLabel = fmt.format(maxRows)
    return if (totalReported > maxRows) {
        "Export auf $capLabel von ${fmt.format(totalReported)} Vorfällen begrenzt."
    } else {
        "Export auf $capLabel Vorfälle begrenzt."
    }
}

private fun sanitizeFilenameSegment(raw: String): String =
    raw.replace(Regex("[^A-Za-z0-9_-]"), "_")
