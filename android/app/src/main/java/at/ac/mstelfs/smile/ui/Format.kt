package at.ac.mstelfs.smile.ui

import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Formats an ISO-8601 timestamp (with or without fractional seconds/offset) as de_AT short date+time. */
fun formatIso(iso: String): String {
    val date = parseIso(iso) ?: return iso.take(16)
    val out = DateTimeFormatter.ofPattern("dd.MM.yy, HH:mm", Locale("de", "AT"))
    return date.atZone(ZoneId.systemDefault()).format(out)
}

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
