package at.ac.mstelfs.smile.data

import java.net.URI

/**
 * Normalizes and validates user-entered server addresses — direct port of the
 * iOS `APIClient.normalizeServerURL` logic.
 *
 * Accepts a bare domain or IP (`smile.schule.intern`, `172.16.1.11`, `172.16.1.11:3000`)
 * by assuming `https://`. Plain `http` requires the scheme to be typed explicitly
 * and is only accepted for verified loopback, `.local`, or strict private IP literals —
 * the login password must not travel in cleartext to any public internet host. Any path,
 * query or userinfo in the input is dropped: the field is a server *address*, not a URL path.
 */
object ServerAddress {
    const val DEFAULT_SERVER_URL = "https://172.16.1.11"

    data class PersistedServerResolution(
        val url: String,
        val rejectedURL: String? = null,
    )

    /**
     * Resolves a persisted server URL on startup. If a previously stored URL is no longer
     * permitted (for example an old `http://` public DDNS URL), falls back to
     * [DEFAULT_SERVER_URL] and reports [rejectedURL] so the UI can fail closed and prompt
     * the user to switch to `https://`.
     */
    fun resolvePersistedServerURL(saved: String?): PersistedServerResolution {
        val trimmed = saved?.trim().orEmpty()
        if (trimmed.isEmpty()) {
            return PersistedServerResolution(DEFAULT_SERVER_URL)
        }
        val normalized = normalizeServerURL(trimmed)
        return if (normalized != null) {
            PersistedServerResolution(normalized)
        } else {
            PersistedServerResolution(DEFAULT_SERVER_URL, rejectedURL = trimmed)
        }
    }

    /** True for loopback, `.local`, and strictly parsed private/link-local/ULA IP literals. */
    fun isPrivateOrLocalHost(host: String): Boolean {
        val h = host.lowercase().removeSurrounding("[", "]")
        if (h == "localhost" || (h.length > ".local".length && h.endsWith(".local"))) return true

        val ipv4 = parseIPv4(h)
        if (ipv4 != null) {
            val a = ipv4[0]
            val b = ipv4[1]
            return a == 10 ||
                (a == 172 && b in 16..31) ||
                (a == 192 && b == 168) ||
                (a == 169 && b == 254) ||
                a == 127
        }

        val ipv6 = parseIPv6(h)
        if (ipv6 != null) {
            val b0 = ipv6[0].toInt() and 0xFF
            val b1 = ipv6[1].toInt() and 0xFF
            val isLoopback = (0 until 15).all { ipv6[it] == 0.toByte() } && ipv6[15] == 1.toByte()
            // Unique-local fc00::/7
            val isUniqueLocal = (b0 and 0xFE) == 0xFC
            // Link-local fe80::/10
            val isLinkLocal = b0 == 0xFE && (b1 and 0xC0) == 0x80
            return isLoopback || isUniqueLocal || isLinkLocal
        }

        return false
    }

    private fun parseIPv4(host: String): IntArray? {
        val labels = host.split(".")
        if (labels.size != 4) return null
        val octets = IntArray(4)
        for (i in 0 until 4) {
            val label = labels[i]
            if (label.isEmpty() || label.length > 3 || !label.all { it in '0'..'9' }) return null
            if (label.length > 1 && label[0] == '0') return null
            val value = label.toIntOrNull() ?: return null
            if (value !in 0..255) return null
            octets[i] = value
        }
        return octets
    }

    private fun parseIPv6(host: String): ByteArray? {
        if (!host.contains(':')) return null
        if ((host.startsWith(":") && !host.startsWith("::")) ||
            (host.endsWith(":") && !host.endsWith("::"))
        ) {
            return null
        }

        val doubleColonParts = host.split("::")
        if (doubleColonParts.size > 2) return null

        val hasCompression = doubleColonParts.size == 2
        val leftPart = doubleColonParts[0]
        val rightPart = if (hasCompression) doubleColonParts[1] else ""

        val leftGroups = if (leftPart.isEmpty()) emptyList() else leftPart.split(":")
        val rightRawGroups = if (rightPart.isEmpty()) emptyList() else rightPart.split(":")

        var ipv4Tail: IntArray? = null
        val effectiveLeftGroups: List<String>
        val rightGroups: List<String>
        val lastGroup = if (hasCompression) rightRawGroups.lastOrNull() else leftGroups.lastOrNull()
        if (lastGroup != null && lastGroup.contains('.')) {
            ipv4Tail = parseIPv4(lastGroup) ?: return null
            if (hasCompression) {
                effectiveLeftGroups = leftGroups
                rightGroups = rightRawGroups.dropLast(1)
            } else {
                effectiveLeftGroups = leftGroups.dropLast(1)
                rightGroups = emptyList()
            }
        } else {
            effectiveLeftGroups = leftGroups
            rightGroups = rightRawGroups
        }

        val targetHexGroups = if (ipv4Tail != null) 6 else 8
        val explicitCount = effectiveLeftGroups.size + rightGroups.size
        if (hasCompression) {
            if (explicitCount >= targetHexGroups) return null
        } else {
            if (explicitCount != targetHexGroups) return null
        }

        fun parseHexGroup(group: String): Int? {
            if (group.isEmpty() || group.length > 4) return null
            if (!group.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
            return group.toIntOrNull(16)
        }

        val bytes = ByteArray(16)
        var byteIndex = 0
        for (group in effectiveLeftGroups) {
            val v = parseHexGroup(group) ?: return null
            bytes[byteIndex++] = ((v ushr 8) and 0xFF).toByte()
            bytes[byteIndex++] = (v and 0xFF).toByte()
        }
        val zeroGroups = targetHexGroups - explicitCount
        byteIndex += zeroGroups * 2
        for (group in rightGroups) {
            val v = parseHexGroup(group) ?: return null
            bytes[byteIndex++] = ((v ushr 8) and 0xFF).toByte()
            bytes[byteIndex++] = (v and 0xFF).toByte()
        }
        if (ipv4Tail != null) {
            for (octet in ipv4Tail) {
                bytes[byteIndex++] = octet.toByte()
            }
        }
        return bytes
    }

    fun isLoopbackHost(host: String): Boolean {
        val h = host.lowercase().removeSurrounding("[", "]")
        return h == "localhost" || h == "127.0.0.1" || h == "::1"
    }

    /** Normalizes a user-entered server address to `scheme://host[:port]`, or null if invalid. */
    fun normalizeServerURL(raw: String): String? {
        var trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        if (!trimmed.contains("://")) trimmed = "https://$trimmed"
        val uri = try {
            URI(trimmed)
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.removeSurrounding("[", "]")
        if (host.isNullOrEmpty() || uri.userInfo != null) return null
        if (scheme != "https" && !(scheme == "http" && isPrivateOrLocalHost(host))) return null
        var normalized = "$scheme://"
        val lowerHost = host.lowercase()
        normalized += if (lowerHost.contains(":")) "[$lowerHost]" else lowerHost
        if (uri.port != -1) normalized += ":${uri.port}"
        return normalized
    }

    fun isAllowedServerURL(raw: String): Boolean = normalizeServerURL(raw) != null

    fun hostOf(serverURL: String): String? =
        try {
            URI(serverURL).host?.removeSurrounding("[", "]")?.lowercase()
        } catch (_: Exception) {
            null
        }
}
