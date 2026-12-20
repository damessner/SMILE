package at.ac.mstelfs.smile.ui

import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

val VIENNA_ZONE: ZoneId = ZoneId.of("Europe/Vienna")
private val DE_AT_LOCALE: Locale = Locale("de", "AT")
private val VIENNA_DATE_TIME_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("dd.MM.yyyy, HH:mm", DE_AT_LOCALE)
private val VIENNA_DATE_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("dd.MM.yyyy", DE_AT_LOCALE)

/** Formats an ISO-8601 timestamp (with or without fractional seconds/offset) as de_AT short date+time. */
fun formatIso(iso: String): String {
    val date = parseIso(iso) ?: return iso.take(16)
    val out = DateTimeFormatter.ofPattern("dd.MM.yy, HH:mm", DE_AT_LOCALE)
    return date.atZone(ZoneId.systemDefault()).format(out)
}

/** Formats an ISO-8601 timestamp in Europe/Vienna time as `dd.MM.yyyy, HH:mm` (matches web TimeoutEscalationModal). */
fun formatViennaDateTime(iso: String?): String {
    if (iso.isNullOrBlank()) return "—"
    val instant = parseIso(iso) ?: return "—"
    return instant.atZone(VIENNA_ZONE).format(VIENNA_DATE_TIME_FMT)
}

/** Formats an ISO-8601 timestamp in Europe/Vienna time as `dd.MM.yyyy`. */
fun formatViennaDate(iso: String?): String {
    if (iso.isNullOrBlank()) return "—"
    val instant = parseIso(iso) ?: return "—"
    return instant.atZone(VIENNA_ZONE).format(VIENNA_DATE_FMT)
}

/** Converts an ISO-8601 UTC string to a Europe/Vienna LocalDateTime for native pickers. */
fun utcIsoToViennaLocalDateTime(iso: String?): LocalDateTime? {
    if (iso.isNullOrBlank()) return null
    val instant = parseIso(iso) ?: return null
    return instant.atZone(VIENNA_ZONE).toLocalDateTime()
}

/** Converts a Europe/Vienna LocalDateTime to a UTC ISO-8601 string for the server API. */
fun viennaLocalDateTimeToUtcIso(localDateTime: LocalDateTime): String =
    localDateTime
        .atZone(VIENNA_ZONE)
        .toInstant()
        .truncatedTo(ChronoUnit.MILLIS)
        .atOffset(ZoneOffset.UTC)
        .format(DateTimeFormatter.ISO_INSTANT)

fun parseIso(iso: String): Instant? = try {
    OffsetDateTime.parse(iso).toInstant()
} catch (_: Exception) {
    try {
        Instant.parse(iso)
    } catch (_: Exception) {
        try {
            LocalDateTime.parse(iso).atZone(ZoneId.systemDefault()).toInstant()
        } catch (_: Exception) {
            null
        }
    }
}

/** "yyyy-MM-dd" for the retroactive date picker (matches the iOS DateFormatter). */
fun formatDateKey(instant: Instant): String =
    LocalDateTime.ofInstant(instant, ZoneId.systemDefault()).format(DateTimeFormatter.ISO_LOCAL_DATE)
