import XCTest
@testable import SMILE

final class AccountSettingsTests: XCTestCase {

    func testUserAndWebUntisModelsDecodeBackendPayloads() throws {
        let userJSON = """
        {
          "id": "u-1",
          "username": "berg",
          "role": "teacher",
          "teacherId": 10,
          "email": "a.berger@ms-telfs.at",
          "hasRecoveryEmail": true,
          "webuntisAutoSyncCards": true
        }
        """.data(using: .utf8)!
        let user = try JSONDecoder().decode(User.self, from: userJSON)
        XCTAssertEqual(user.email, "a.berger@ms-telfs.at")
        XCTAssertEqual(user.hasRecoveryEmail, true)
        XCTAssertEqual(user.webuntisAutoSyncCards, true)

        let outboxJSON = """
        {
          "items": [
            {
              "id": "uuid-1",
              "kind": "classreg",
              "status": "failed",
              "attempts": 3,
              "maxAttempts": 5,
              "lastError": "Auth failed",
              "pupilName": "Muster Anna",
              "className": "3a",
              "canRetry": true,
              "deliveryMode": "personal"
            }
          ],
          "pendingCount": 0,
          "failedCount": 1,
          "canRetryAny": true,
          "serviceAccountAvailable": false
        }
        """.data(using: .utf8)!
        let outbox = try JSONDecoder().decode(WebUntisOutboxResponse.self, from: outboxJSON)
        XCTAssertEqual(outbox.failedCount, 1)
        XCTAssertTrue(outbox.canRetryAny)
        XCTAssertEqual(outbox.items.first?.pupilName, "Muster Anna")

        let notifJSON = """
        {
          "email": "a.berger@ms-telfs.at",
          "classes": [
            {
              "classId": 1,
              "className": "3a",
              "green": true,
              "yellow": false,
              "red": true,
              "timeout": false,
              "cooldown": false,
              "weeklyDigest": true
            }
          ]
        }
        """.data(using: .utf8)!
        let prefs = try JSONDecoder().decode(NotificationPreferencesResponse.self, from: notifJSON)
        XCTAssertEqual(prefs.email, "a.berger@ms-telfs.at")
        XCTAssertEqual(prefs.classes.count, 1)
        XCTAssertTrue(prefs.classes[0].hasAnyFlag)
    }

    func testValidationGuardsAndEmailRules() {
        let teacher = User(
            id: "1", username: "berg", role: "teacher",
            teacherId: 1, teacher: TeacherInfo(id: 1, shortName: "BERG", fullName: "Anna Berger")
        )
        let viewAsTeacher = User(
            id: "1", username: "berg", role: "teacher",
            teacherId: 1, teacher: nil, viewAs: true, actUsername: "hub"
        )
        let pupil = User(id: "2", username: "p1", role: "pupil", teacherId: nil, teacher: nil)

        XCTAssertTrue(AccountSettingsValidation.canAccessStaffSettings(teacher))
        XCTAssertFalse(AccountSettingsValidation.canAccessStaffSettings(pupil))
        XCTAssertTrue(AccountSettingsValidation.canMutateStaffSettings(teacher, isDemoMode: false))
        XCTAssertFalse(AccountSettingsValidation.canMutateStaffSettings(teacher, isDemoMode: true))
        XCTAssertFalse(AccountSettingsValidation.canMutateStaffSettings(viewAsTeacher, isDemoMode: false))
        XCTAssertFalse(AccountSettingsValidation.canMutateAccountSettings(viewAsTeacher, isDemoMode: false))

        let activeSub = NotificationClassSubscription(
            classId: 1, className: "3a",
            green: false, yellow: false, red: false,
            timeout: false, cooldown: false, weeklyDigest: true
        )
        XCTAssertNotNil(AccountSettingsValidation.validateNotificationSave(email: "", classes: [activeSub]))
        XCTAssertNotNil(AccountSettingsValidation.validateNotificationSave(email: "not-an-email", classes: [activeSub]))
        XCTAssertNil(AccountSettingsValidation.validateNotificationSave(email: "a.berger@ms-telfs.at", classes: [activeSub]))

        XCTAssertNil(AccountSettingsValidation.validateRecoveryEmail(""))
        XCTAssertNotNil(AccountSettingsValidation.validateRecoveryEmail("bad"))
        XCTAssertNil(AccountSettingsValidation.validateRecoveryEmail("a.berger@ms-telfs.at"))

        XCTAssertNotNil(AccountSettingsValidation.validatePasswordChange(currentPassword: "", newPassword: "NewPassword123!", confirmPassword: "NewPassword123!"))
        XCTAssertNotNil(AccountSettingsValidation.validatePasswordChange(currentPassword: "OldPassword123!", newPassword: "short", confirmPassword: "short"))
        XCTAssertNotNil(AccountSettingsValidation.validatePasswordChange(currentPassword: "OldPassword123!", newPassword: "NewPassword123!", confirmPassword: "OtherPassword1!"))
        XCTAssertNotNil(AccountSettingsValidation.validatePasswordChange(currentPassword: "SamePassword12!", newPassword: "SamePassword12!", confirmPassword: "SamePassword12!"))
        XCTAssertNil(AccountSettingsValidation.validatePasswordChange(currentPassword: "OldPassword123!", newPassword: "NewPassword123!", confirmPassword: "NewPassword123!"))
    }

    func testBuildURLRequestForAccountSettingsEndpoints() throws {
        let base = "https://172.16.1.11"
        XCTAssertEqual(try APIClient.buildURLRequest(baseURL: base, path: "/webuntis/status").httpMethod, "GET")
        XCTAssertEqual(try APIClient.buildURLRequest(baseURL: base, path: "/webuntis/account/disconnect", method: "POST").httpMethod, "POST")
        XCTAssertEqual(try APIClient.buildURLRequest(baseURL: base, path: "/webuntis/auto-sync-cards", method: "PUT", body: ["enabled": true]).httpMethod, "PUT")
        XCTAssertEqual(try APIClient.buildURLRequest(baseURL: base, path: "/webuntis/outbox/failed", method: "DELETE").httpMethod, "DELETE")
        XCTAssertEqual(try APIClient.buildURLRequest(baseURL: base, path: "/notifications/preferences", method: "PUT", body: ["email": "", "subscriptions": [[String: Any]]()]).httpMethod, "PUT")
        XCTAssertEqual(try APIClient.buildURLRequest(baseURL: base, path: "/auth/me/email", method: "PUT", body: ["email": NSNull()]).httpMethod, "PUT")
    }
}
