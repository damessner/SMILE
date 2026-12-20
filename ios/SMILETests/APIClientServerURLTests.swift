import XCTest
@testable import SMILE

final class APIClientServerURLTests: XCTestCase {

    func testRejectsHttpForPublicDdnsAndSpoofedPrivateHostnames() {
        XCTAssertNil(APIClient.normalizeServerURL("http://demo.dpdns.org:3000"))
        XCTAssertNil(APIClient.normalizeServerURL("http://fc-test.example.com"))
        XCTAssertNil(APIClient.normalizeServerURL("http://fd-test.example.com"))
        XCTAssertNil(APIClient.normalizeServerURL("http://fe80-test.example.com"))
        XCTAssertNil(APIClient.normalizeServerURL("http://10.0.0.1.example.com"))
        XCTAssertEqual(APIClient.normalizeServerURL("demo.dpdns.org"), "https://demo.dpdns.org")
    }

    func testRejectsHttpForAllFormerlyWhitelistedDdnsDomains() {
        let ddnsDomains = [
            "ddns.net", "dpdns.org", "duckdns.org", "dynu.net",
            "myfritz.net", "no-ip.com", "no-ip.org", "spdyn.de",
        ]
        for domain in ddnsDomains {
            XCTAssertNil(APIClient.normalizeServerURL("http://\(domain)"))
            XCTAssertNil(APIClient.normalizeServerURL("http://school.\(domain):3000"))
            XCTAssertEqual(APIClient.normalizeServerURL("https://school.\(domain)"), "https://school.\(domain)")
            XCTAssertEqual(APIClient.normalizeServerURL("school.\(domain)"), "https://school.\(domain)")
        }
    }

    func testAcceptsLegitimateHttpsAndLocalOrPrivateHttpURLs() {
        XCTAssertEqual(APIClient.normalizeServerURL("https://smiletelfs.dpdns.org"), "https://smiletelfs.dpdns.org")
        XCTAssertEqual(APIClient.normalizeServerURL("smiletelfs.dpdns.org"), "https://smiletelfs.dpdns.org")
        XCTAssertEqual(APIClient.normalizeServerURL("http://localhost:3000"), "http://localhost:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://127.0.0.1:3000"), "http://127.0.0.1:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://[::1]:3000"), "http://[::1]:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://[fd00::1]:3000"), "http://[fd00::1]:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://[fc00::1]:3000"), "http://[fc00::1]:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://[fe80::1]:3000"), "http://[fe80::1]:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://[febf::1]:3000"), "http://[febf::1]:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://192.168.1.10:3000"), "http://192.168.1.10:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://10.0.0.5:3000"), "http://10.0.0.5:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://172.16.1.11:3000"), "http://172.16.1.11:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://172.31.255.254:3000"), "http://172.31.255.254:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://169.254.1.1:3000"), "http://169.254.1.1:3000")
        XCTAssertEqual(APIClient.normalizeServerURL("http://smile.local:3000"), "http://smile.local:3000")
    }

    func testStrictIPLiteralParsingRejectsPublicAndMalformedHosts() {
        // Public IPv4 addresses
        XCTAssertNil(APIClient.normalizeServerURL("http://8.8.8.8"))
        XCTAssertNil(APIClient.normalizeServerURL("http://172.15.255.255"))
        XCTAssertNil(APIClient.normalizeServerURL("http://172.32.0.1"))
        XCTAssertNil(APIClient.normalizeServerURL("http://192.169.1.1"))
        XCTAssertNil(APIClient.normalizeServerURL("http://11.0.0.1"))

        // Malformed IPv4 / non-numeric labels
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("10.0.0.1.example.com"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("192.168.1.1.attacker.tld"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("10.0.0.256"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("10.0.0"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("10.0.0.1.2"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("010.0.0.1"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost(".local"))

        // Public / non-private IPv6 and spoofed prefixes
        XCTAssertNil(APIClient.normalizeServerURL("http://[2001:db8::1]:3000"))
        XCTAssertNil(APIClient.normalizeServerURL("http://[fec0::1]:3000"))
        XCTAssertNil(APIClient.normalizeServerURL("http://[fe7f::1]:3000"))
        XCTAssertNil(APIClient.normalizeServerURL("http://[fbff::1]:3000"))
        XCTAssertNil(APIClient.normalizeServerURL("http://[fe00::1]:3000"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("fe80.example.com"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("fc00.example.com"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("fd00.example.com"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("fd00:::1"))
        XCTAssertFalse(APIClient.isPrivateOrLocalHost("::"))

        // Valid expanded IPv6 loopback
        XCTAssertTrue(APIClient.isPrivateOrLocalHost("0:0:0:0:0:0:0:1"))

        // Disallowed schemes and userinfo
        XCTAssertNil(APIClient.normalizeServerURL("ftp://127.0.0.1"))
        XCTAssertNil(APIClient.normalizeServerURL("http://user:pass@127.0.0.1:3000"))
    }

    func testPersistedURLMigrationFailsClosedForLegacyHttpDdns() {
        let empty = APIClient.resolvePersistedServerURL(nil)
        XCTAssertEqual(empty.url, APIClient.defaultServerURL)
        XCTAssertNil(empty.rejectedURL)

        let validHttps = APIClient.resolvePersistedServerURL("https://smiletelfs.dpdns.org")
        XCTAssertEqual(validHttps.url, "https://smiletelfs.dpdns.org")
        XCTAssertNil(validHttps.rejectedURL)

        let legacyHttpDdns = APIClient.resolvePersistedServerURL("http://smiletelfs.dpdns.org:3000")
        XCTAssertEqual(legacyHttpDdns.url, APIClient.defaultServerURL)
        XCTAssertEqual(legacyHttpDdns.rejectedURL, "http://smiletelfs.dpdns.org:3000")

        let validLoopback = APIClient.resolvePersistedServerURL("http://127.0.0.1:3000")
        XCTAssertEqual(validLoopback.url, "http://127.0.0.1:3000")
        XCTAssertNil(validLoopback.rejectedURL)
    }

    func testUserDecodesWebUntisAutoSyncCardsAndBuildsPutRequest() throws {
        let jsonNull = """
        {"id":"u1","username":"hub","role":"teacher","webuntisAutoSyncCards":null}
        """.data(using: .utf8)!
        let userNull = try JSONDecoder().decode(User.self, from: jsonNull)
        XCTAssertNil(userNull.webuntisAutoSyncCards)

        let jsonTrue = """
        {"id":"u1","username":"hub","role":"teacher","webuntisAutoSyncCards":true}
        """.data(using: .utf8)!
        let userTrue = try JSONDecoder().decode(User.self, from: jsonTrue)
        XCTAssertEqual(userTrue.webuntisAutoSyncCards, true)

        let responseJson = """
        {"success":true,"webuntisAutoSyncCards":false}
        """.data(using: .utf8)!
        let response = try JSONDecoder().decode(WebUntisAutoSyncResponse.self, from: responseJson)
        XCTAssertTrue(response.success)
        XCTAssertFalse(response.webuntisAutoSyncCards)

        let req = try APIClient.buildURLRequest(
            baseURL: "https://smile.schule.at",
            path: "/webuntis/auto-sync-cards",
            method: "PUT",
            body: ["enabled": true]
        )
        XCTAssertEqual(req.httpMethod, "PUT")
        XCTAssertEqual(req.url?.absoluteString, "https://smile.schule.at/api/webuntis/auto-sync-cards")
    }
}
