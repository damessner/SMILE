package at.ac.mstelfs.smile.data

import java.net.URI

/**
 * Normalizes and validates user-entered server addresses — direct port of the
 * iOS `APIClient.normalizeServerURL` logic.
 *
 * Accepts a bare domain or IP (`smile.schule.intern`, `172.16.1.11`, `172.16.1.11:3000`)
 * by assuming `https://`. Plain `http` requires the scheme to be typed explicitly
 * (`http://smiletelfs.dpdns.org:3000`) and is only accepted for private/local hosts
 * and the whitelisted DDNS domains — the login password must not travel in cleartext
 * to an arbitrary internet host. Any path, query or userinfo in the input is dropped:
 * the field is a server *address*, not a URL path.
 */
object ServerAddress {
    const val DEFAULT_SERVER_URL = "https://172.16.1.11"

    /**
     * DDNS providers for which plain `http://` is allowed when the user types the scheme
     * explicitly. Must stay in sync with `res/xml/network_security_config.xml` — without
     * the matching domain-config entry Android blocks the insecure load even though the
     * app accepts the address.
     */
    val insecureHTTPDomainSuffixes = listOf(
        "ddns.net", "dpdns.org", "duckdns.org", "dynu.net",
        "myfritz.net", "no-ip.com", "no-ip.org", "spdyn.de",
    )

    /** True for loopback, `.local`, private/ULA IP ranges and the whitelisted DDNS domains. */
    fun isPrivateOrLocalHost(host: String): Boolean {
        val h = host.lowercase().removeSurrounding("[", "]")
        if (h == "localhost" || h == "127.0.0.1" || h == "::1" || h.endsWith(".local")) return true
        // IPv6 link-local / unique-local
        if (h.startsWith("fe80") || h.startsWith("fc") || h.startsWith("fd")) return true
        for (suffix in insecureHTTPDomainSuffixes) {
            if (h == suffix || h.endsWith(".$suffix")) return true
        }
        // IPv4 private ranges (10/8, 172.16/12, 192.168/16, 169.254/16)
        val parts = h.split(".").mapNotNull { it.toIntOrNull() }
        if (parts.size != 4) return false
        val a = parts[0]
        val b = parts[1]
        return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 169 && b == 254)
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
