package at.ac.mstelfs.smile.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerAddressTest {

    @Test
    fun rejectsHttpForPublicDdnsAndSpoofedPrivateHostnames() {
        // Key acceptance criteria assertions
        assertNull(ServerAddress.normalizeServerURL("http://demo.dpdns.org:3000"))
        assertNull(ServerAddress.normalizeServerURL("http://fc-test.example.com"))
        assertNull(ServerAddress.normalizeServerURL("http://fd-test.example.com"))
        assertNull(ServerAddress.normalizeServerURL("http://fe80-test.example.com"))
        assertNull(ServerAddress.normalizeServerURL("http://10.0.0.1.example.com"))
        assertEquals("https://demo.dpdns.org", ServerAddress.normalizeServerURL("demo.dpdns.org"))
    }

    @Test
    fun rejectsHttpForAllFormerlyWhitelistedDdnsDomains() {
        val ddnsDomains = listOf(
            "ddns.net", "dpdns.org", "duckdns.org", "dynu.net",
            "myfritz.net", "no-ip.com", "no-ip.org", "spdyn.de",
        )
        for (domain in ddnsDomains) {
            assertNull("Expected http://$domain to be rejected", ServerAddress.normalizeServerURL("http://$domain"))
            assertNull("Expected http://school.$domain:3000 to be rejected", ServerAddress.normalizeServerURL("http://school.$domain:3000"))
            assertEquals("https://school.$domain", ServerAddress.normalizeServerURL("https://school.$domain"))
            assertEquals("https://school.$domain", ServerAddress.normalizeServerURL("school.$domain"))
        }
    }

    @Test
    fun acceptsLegitimateHttpsAndLocalOrPrivateHttpUrls() {
        assertEquals("https://smiletelfs.dpdns.org", ServerAddress.normalizeServerURL("https://smiletelfs.dpdns.org"))
        assertEquals("https://smiletelfs.dpdns.org", ServerAddress.normalizeServerURL("smiletelfs.dpdns.org"))
        assertEquals("http://localhost:3000", ServerAddress.normalizeServerURL("http://localhost:3000"))
        assertEquals("http://127.0.0.1:3000", ServerAddress.normalizeServerURL("http://127.0.0.1:3000"))
        assertEquals("http://[::1]:3000", ServerAddress.normalizeServerURL("http://[::1]:3000"))
        assertEquals("http://[fd00::1]:3000", ServerAddress.normalizeServerURL("http://[fd00::1]:3000"))
        assertEquals("http://[fc00::1]:3000", ServerAddress.normalizeServerURL("http://[fc00::1]:3000"))
        assertEquals("http://[fe80::1]:3000", ServerAddress.normalizeServerURL("http://[fe80::1]:3000"))
        assertEquals("http://[febf::1]:3000", ServerAddress.normalizeServerURL("http://[febf::1]:3000"))
        assertEquals("http://192.168.1.10:3000", ServerAddress.normalizeServerURL("http://192.168.1.10:3000"))
        assertEquals("http://10.0.0.5:3000", ServerAddress.normalizeServerURL("http://10.0.0.5:3000"))
        assertEquals("http://172.16.1.11:3000", ServerAddress.normalizeServerURL("http://172.16.1.11:3000"))
        assertEquals("http://172.31.255.254:3000", ServerAddress.normalizeServerURL("http://172.31.255.254:3000"))
        assertEquals("http://169.254.1.1:3000", ServerAddress.normalizeServerURL("http://169.254.1.1:3000"))
        assertEquals("http://smile.local:3000", ServerAddress.normalizeServerURL("http://smile.local:3000"))
    }

    @Test
    fun strictIpLiteralParsingRejectsPublicAndMalformedHosts() {
        // Public IPv4 addresses
        assertNull(ServerAddress.normalizeServerURL("http://8.8.8.8"))
        assertNull(ServerAddress.normalizeServerURL("http://172.15.255.255"))
        assertNull(ServerAddress.normalizeServerURL("http://172.32.0.1"))
        assertNull(ServerAddress.normalizeServerURL("http://192.169.1.1"))
        assertNull(ServerAddress.normalizeServerURL("http://11.0.0.1"))

        // Malformed IPv4 / non-numeric labels
        assertFalse(ServerAddress.isPrivateOrLocalHost("10.0.0.1.example.com"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("192.168.1.1.attacker.tld"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("10.0.0.256"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("10.0.0"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("10.0.0.1.2"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("010.0.0.1"))
        assertFalse(ServerAddress.isPrivateOrLocalHost(".local"))

        // Public / non-private IPv6 and spoofed prefixes
        assertNull(ServerAddress.normalizeServerURL("http://[2001:db8::1]:3000"))
        assertNull(ServerAddress.normalizeServerURL("http://[fec0::1]:3000"))
        assertNull(ServerAddress.normalizeServerURL("http://[fe7f::1]:3000"))
        assertNull(ServerAddress.normalizeServerURL("http://[fbff::1]:3000"))
        assertNull(ServerAddress.normalizeServerURL("http://[fe00::1]:3000"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("fe80.example.com"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("fc00.example.com"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("fd00.example.com"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("fd00:::1"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("fd00::1::2"))
        assertFalse(ServerAddress.isPrivateOrLocalHost("::"))

        // Valid expanded IPv6 loopback
        assertTrue(ServerAddress.isPrivateOrLocalHost("0:0:0:0:0:0:0:1"))

        // Disallowed schemes and userinfo
        assertNull(ServerAddress.normalizeServerURL("ftp://127.0.0.1"))
        assertNull(ServerAddress.normalizeServerURL("http://user:pass@127.0.0.1:3000"))
    }

    @Test
    fun persistedUrlMigrationFailsClosedForLegacyHttpDdns() {
        val empty = ServerAddress.resolvePersistedServerURL(null)
        assertEquals(ServerAddress.DEFAULT_SERVER_URL, empty.url)
        assertNull(empty.rejectedURL)

        val validHttps = ServerAddress.resolvePersistedServerURL("https://smiletelfs.dpdns.org")
        assertEquals("https://smiletelfs.dpdns.org", validHttps.url)
        assertNull(validHttps.rejectedURL)

        val legacyHttpDdns = ServerAddress.resolvePersistedServerURL("http://smiletelfs.dpdns.org:3000")
        assertEquals(ServerAddress.DEFAULT_SERVER_URL, legacyHttpDdns.url)
        assertEquals("http://smiletelfs.dpdns.org:3000", legacyHttpDdns.rejectedURL)

        val validLoopback = ServerAddress.resolvePersistedServerURL("http://127.0.0.1:3000")
        assertEquals("http://127.0.0.1:3000", validLoopback.url)
        assertNull(validLoopback.rejectedURL)
    }
}
