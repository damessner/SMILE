import XCTest
@testable import SMILE

private final class MockPasswordResetURLProtocol: URLProtocol {
    static var requestHandler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    static var capturedRequests: [URLRequest] = []

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        Self.capturedRequests.append(request)
        guard let handler = Self.requestHandler else {
            client?.urlProtocol(self, didFailWithError: URLError(.unknown))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}

    static func makeResponse(url: URL, statusCode: Int) -> HTTPURLResponse {
        HTTPURLResponse(
            url: url,
            statusCode: statusCode,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
    }

    static func bodyData(from request: URLRequest) -> Data? {
        if let body = request.httpBody {
            return body
        }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}

@MainActor
final class PasswordResetClientTests: XCTestCase {

    override func tearDown() {
        MockPasswordResetURLProtocol.requestHandler = nil
        MockPasswordResetURLProtocol.capturedRequests = []
        super.tearDown()
    }

    private func makeClient(baseURL: String = "https://smile.schule.intern") -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockPasswordResetURLProtocol.self]
        let session = URLSession(configuration: config)
        let tempFile = FileManager.default.temporaryDirectory
            .appendingPathComponent("smile-reset-test-\(UUID().uuidString)")
            .appendingPathComponent("outbox.json")
        let outbox = OfflineOutboxStore(fileURL: tempFile, enableNetworkMonitoring: false)
        return APIClient(baseURL: baseURL, session: session, outbox: outbox)
    }

    func testDecodesPasswordResetResponses() throws {
        let enabledStatus = try JSONDecoder().decode(
            PasswordResetStatusResponse.self,
            from: Data(#"{"enabled":true}"#.utf8)
        )
        XCTAssertTrue(enabledStatus.enabled)

        let disabledStatus = try JSONDecoder().decode(
            PasswordResetStatusResponse.self,
            from: Data(#"{"enabled":false}"#.utf8)
        )
        XCTAssertFalse(disabledStatus.enabled)

        let forgot = try JSONDecoder().decode(
            ForgotPasswordResponse.self,
            from: Data(#"{"success":true,"notice":"Link wurde versendet."}"#.utf8)
        )
        XCTAssertTrue(forgot.success)
        XCTAssertEqual(forgot.notice, "Link wurde versendet.")

        let forgotWithoutNotice = try JSONDecoder().decode(
            ForgotPasswordResponse.self,
            from: Data(#"{"success":true}"#.utf8)
        )
        XCTAssertTrue(forgotWithoutNotice.success)
        XCTAssertNil(forgotWithoutNotice.notice)
    }

    func testGetPasswordResetStatusReturnsEnabledFromServer() async {
        let client = makeClient()
        MockPasswordResetURLProtocol.requestHandler = { request in
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.url?.absoluteString, "https://smile.schule.intern/api/auth/password-reset-status")
            let data = Data(#"{"enabled":true}"#.utf8)
            return (MockPasswordResetURLProtocol.makeResponse(url: request.url!, statusCode: 200), data)
        }

        let status = await client.getPasswordResetStatus()
        XCTAssertTrue(status.enabled)
    }

    func testGetPasswordResetStatusFallsBackToFalseWhenOfflineOrInvalid() async {
        let client = makeClient()

        // Network offline error
        MockPasswordResetURLProtocol.requestHandler = { _ in
            throw URLError(.notConnectedToInternet)
        }
        let offlineStatus = await client.getPasswordResetStatus()
        XCTAssertFalse(offlineStatus.enabled)

        // HTTP 500 server error
        MockPasswordResetURLProtocol.requestHandler = { request in
            (MockPasswordResetURLProtocol.makeResponse(url: request.url!, statusCode: 500), Data(#"{"error":"Serverfehler"}"#.utf8))
        }
        let errorStatus = await client.getPasswordResetStatus()
        XCTAssertFalse(errorStatus.enabled)

        // Disallowed public http:// custom server URL should not even hit the network
        MockPasswordResetURLProtocol.capturedRequests = []
        let insecureStatus = await client.getPasswordResetStatus(serverURL: "http://demo.dpdns.org")
        XCTAssertFalse(insecureStatus.enabled)
        XCTAssertTrue(MockPasswordResetURLProtocol.capturedRequests.isEmpty)
    }

    func testRequestPasswordResetRejectsEmptyIdentifierWithoutNetworkCall() async {
        let client = makeClient()
        MockPasswordResetURLProtocol.requestHandler = { _ in
            XCTFail("Network should not be called for empty identifier")
            throw URLError(.badURL)
        }

        do {
            _ = try await client.requestPasswordReset(identifier: "   \n\t  ")
            XCTFail("Expected empty identifier to throw")
        } catch let error as APIError {
            if case .serverError(let status, _, let code) = error {
                XCTAssertEqual(status, 400)
                XCTAssertEqual(code, "EMPTY_IDENTIFIER")
            } else {
                XCTFail("Unexpected APIError: \(error)")
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        XCTAssertTrue(MockPasswordResetURLProtocol.capturedRequests.isEmpty)
    }

    func testRequestPasswordResetSendsTrimmedIdentifierAndReturnsNotice() async throws {
        let client = makeClient()
        let expectedNotice = "Falls ein passendes Konto mit hinterlegter E-Mail-Adresse existiert, wurde ein Link zum Zurücksetzen versendet."

        MockPasswordResetURLProtocol.requestHandler = { request in
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.url?.absoluteString, "https://ms-telfs.smile-schule.at/api/auth/forgot-password")
            let bodyData = MockPasswordResetURLProtocol.bodyData(from: request)
            let json = try JSONSerialization.jsonObject(with: bodyData ?? Data()) as? [String: String]
            XCTAssertEqual(json?["identifier"], "ofj")
            let payload = #"{"success":true,"notice":"\#(expectedNotice)"}"#
            return (MockPasswordResetURLProtocol.makeResponse(url: request.url!, statusCode: 200), Data(payload.utf8))
        }

        let response = try await client.requestPasswordReset(
            identifier: "  ofj  ",
            serverURL: "ms-telfs.smile-schule.at"
        )
        XCTAssertTrue(response.success)
        XCTAssertEqual(response.notice, expectedNotice)
    }

    func testRequestPasswordResetSurfacesRateLimitErrorAndBlocksInsecureHost() async {
        let client = makeClient()
        MockPasswordResetURLProtocol.requestHandler = { request in
            let payload = #"{"error":"Zu viele Anfragen. Bitte später erneut versuchen.","code":"RATE_LIMITED"}"#
            return (MockPasswordResetURLProtocol.makeResponse(url: request.url!, statusCode: 429), Data(payload.utf8))
        }

        do {
            _ = try await client.requestPasswordReset(identifier: "ofj")
            XCTFail("Expected 429 error to throw")
        } catch let error as APIError {
            if case .serverError(let status, let message, let code) = error {
                XCTAssertEqual(status, 429)
                XCTAssertEqual(code, "RATE_LIMITED")
                XCTAssertTrue(message.contains("Zu viele Anfragen"))
            } else {
                XCTFail("Unexpected APIError: \(error)")
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        MockPasswordResetURLProtocol.capturedRequests = []
        do {
            _ = try await client.requestPasswordReset(identifier: "ofj", serverURL: "http://demo.dpdns.org")
            XCTFail("Expected disallowed http:// host to throw invalidURL")
        } catch APIError.invalidURL {
            // Expected
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        XCTAssertTrue(MockPasswordResetURLProtocol.capturedRequests.isEmpty)
    }
}
