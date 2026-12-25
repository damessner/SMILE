import Foundation
import SwiftUI

enum LiveSyncConstants {
    static let lwClassId = 999
}

enum LiveSyncAlertKind: Equatable {
    case noShow
    case resolved
    case overdue
}

struct LiveSyncAlert: Identifiable, Equatable {
    let id: UUID
    let kind: LiveSyncAlertKind
    let incidentId: String?
    let titlePrefix: String
    let messageBody: String

    init(
        id: UUID = UUID(),
        kind: LiveSyncAlertKind,
        incidentId: String? = nil,
        titlePrefix: String,
        messageBody: String
    ) {
        self.id = id
        self.kind = kind
        self.incidentId = incidentId
        self.titlePrefix = titlePrefix
        self.messageBody = messageBody
    }

    var fullMessage: String {
        "\(titlePrefix) \(messageBody)"
    }
}

enum LiveSyncRefreshDomain: Equatable {
    case timeout
    case card
    case escalation
}

struct ParsedLiveSyncRefreshEvent: Equatable {
    let type: String
    let domain: LiveSyncRefreshDomain
    let deduplicationKey: String
}

struct LiveSyncRouteResult: Equatable {
    let domain: LiveSyncRefreshDomain
    let alert: LiveSyncAlert?
}

struct ParsedTimeoutEvent: Equatable {
    let type: String
    let incidentId: String?
    let classId: Int?
    let sentByTeacherId: Int?
    let pupilName: String?
    let className: String?
    let resolutionNote: String?
}

enum PasswordResetHelpers {
    /// Extracts a reset token from either a raw token or a pasted SMILE reset URL
    /// (`.../#resetToken=...` or `...?resetToken=...`).
    static func extractResetToken(from rawInput: String) -> String {
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }

        var paramStrings: [String] = []
        if let hashIndex = trimmed.firstIndex(of: "#") {
            let afterHash = trimmed[trimmed.index(after: hashIndex)...]
            if !afterHash.isEmpty {
                paramStrings.append(String(afterHash))
            }
        }
        if let queryIndex = trimmed.firstIndex(of: "?") {
            let start = trimmed.index(after: queryIndex)
            let end = trimmed.firstIndex(of: "#") ?? trimmed.endIndex
            if start < end {
                paramStrings.append(String(trimmed[start..<end]))
            }
        }

        for paramString in paramStrings {
            for pair in paramString.split(separator: "&") {
                let parts = pair.split(separator: "=", maxSplits: 1)
                if parts.count == 2 && parts[0] == "resetToken" {
                    let rawValue = String(parts[1])
                    let decoded = (rawValue.removingPercentEncoding ?? rawValue)
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    if !decoded.isEmpty {
                        return decoded
                    }
                }
            }
        }
        return trimmed
    }

    /// Client-side password validation matching `client/src/components/LoginModal.tsx`.
    static func validateNewPassword(_ password: String, confirmPassword: String) -> String? {
        if password != confirmPassword {
            return "Die neuen Passwörter stimmen nicht überein."
        }
        if password.count < 12 {
            return "Das neue Passwort muss mindestens 12 Zeichen lang sein."
        }
        if password.utf8.count > 72 {
            return "Das Passwort ist zu lang (höchstens 72 Byte; Umlaute zählen doppelt)."
        }
        let hasLower = password.contains { $0 >= "a" && $0 <= "z" }
        let hasUpper = password.contains { $0 >= "A" && $0 <= "Z" }
        let hasDigit = password.contains { $0 >= "0" && $0 <= "9" }
        if !hasLower || !hasUpper || !hasDigit {
            return "Das Passwort muss Groß- und Kleinbuchstaben sowie eine Ziffer enthalten."
        }
        return nil
    }
}

enum LiveSyncEventParser {
    private static let timeoutAlertTypes: Set<String> = [
        "TIMEOUT_NO_SHOW",
        "TIMEOUT_RESOLVED",
        "TIMEOUT_OVERDUE",
    ]

    static let timeoutRefreshTypes: Set<String> = [
        "TIMEOUT_ISSUED",
        "TIMEOUT_CHECKED_IN",
        "TIMEOUT_RESOLVED",
        "TIMEOUT_NO_SHOW",
        "TIMEOUT_OVERDUE",
        "TIMEOUT_DELETED",
    ]

    static let cardRefreshTypes: Set<String> = [
        "CARD_ISSUED",
        "CARDS_BULK_ISSUED",
        "CARD_REVOKED",
        "CARDS_BULK_REVOKED",
        "CARD_NOTE_UPDATED",
    ]

    static let escalationRefreshTypes: Set<String> = [
        "TIMEOUT_ESCALATION_UPDATED",
    ]

    static func refreshDomain(for type: String) -> LiveSyncRefreshDomain? {
        if timeoutRefreshTypes.contains(type) { return .timeout }
        if cardRefreshTypes.contains(type) { return .card }
        if escalationRefreshTypes.contains(type) { return .escalation }
        return nil
    }

    static func parseType(from rawMessage: String) -> String? {
        guard let data = rawMessage.data(using: .utf8),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return nil
        }
        return readTrimmedString(root["type"])
    }

    static func parseRefreshEvent(from rawMessage: String) -> ParsedLiveSyncRefreshEvent? {
        guard let data = rawMessage.data(using: .utf8),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = readTrimmedString(root["type"]),
              let domain = refreshDomain(for: type) else {
            return nil
        }

        let key = buildDeduplicationKey(type: type, domain: domain, root: root)
        return ParsedLiveSyncRefreshEvent(
            type: type,
            domain: domain,
            deduplicationKey: key
        )
    }

    private static func buildDeduplicationKey(
        type: String,
        domain: LiveSyncRefreshDomain,
        root: [String: Any]
    ) -> String {
        switch domain {
        case .timeout:
            let incident = root["incident"] as? [String: Any]
            let incidentId = readTrimmedString(incident?["id"])
                ?? readTrimmedString(root["incidentId"])
                ?? readTrimmedString(root["id"])
            if let id = incidentId, !id.isEmpty {
                return "\(type)|\(id)"
            }
            let classId = readInt(root["classId"])
                ?? readInt(incident?["classId"])
                ?? readInt(incident?["class_id"])
            let pupilId = readInt(root["pupilId"])
                ?? readInt(incident?["pupilId"])
                ?? readInt(incident?["pupil_id"])
            let pupilName = readTrimmedString(root["pupilName"])
                ?? readTrimmedString(incident?["pupilName"])
                ?? readTrimmedString(incident?["pupil_name"])
            let resolutionNote = readTrimmedString(root["resolutionNote"])
                ?? readTrimmedString(incident?["resolutionNote"])
                ?? readTrimmedString(incident?["resolution_note"])
            return "\(type)|\(classId.map(String.init) ?? "")|\(pupilId.map(String.init) ?? "")|\(pupilName ?? "")|\(resolutionNote ?? "")"

        case .escalation:
            let escalation = root["escalation"] as? [String: Any]
            let escalationId = readTrimmedString(escalation?["id"])
                ?? readTrimmedString(root["id"])
            let pupilId = readInt(root["pupilId"])
                ?? readInt(escalation?["pupilId"])
                ?? readInt(escalation?["pupil_id"])
            let milestoneCount = readInt(root["milestoneCount"])
                ?? readInt(escalation?["milestoneCount"])
                ?? readInt(escalation?["milestone_count"])
            let status = readTrimmedString(root["status"])
                ?? readTrimmedString(escalation?["status"])
            let updatedAt = readTrimmedString(escalation?["updatedAt"])
                ?? readTrimmedString(escalation?["updated_at"])
                ?? readTrimmedString(root["updatedAt"])
            return "\(type)|\(escalationId ?? "")|\(pupilId.map(String.init) ?? "")|\(milestoneCount.map(String.init) ?? "")|\(status ?? "")|\(updatedAt ?? "")"

        case .card:
            let card = root["card"] as? [String: Any]
            let classId = readInt(root["classId"])
                ?? readInt(card?["classId"])
                ?? readInt(card?["class_id"])
            if type == "CARDS_BULK_ISSUED" || type == "CARDS_BULK_REVOKED" {
                var ids: [String] = []
                if let rawIds = root["cardIds"] as? [Any] {
                    ids = rawIds.compactMap { readTrimmedString($0) }
                } else if let rawCards = root["cards"] as? [[String: Any]] {
                    ids = rawCards.compactMap { readTrimmedString($0["id"]) }
                }
                let joinedIds = ids.sorted().joined(separator: ",")
                return "\(type)|\(classId.map(String.init) ?? "")|\(joinedIds)"
            }
            let cardId = readTrimmedString(card?["id"])
                ?? readTrimmedString(root["cardId"])
                ?? readTrimmedString(root["id"])
            let pupilId = readInt(root["pupilId"])
                ?? readInt(card?["pupilId"])
                ?? readInt(card?["pupil_id"])
            let updatedAt = readTrimmedString(card?["updatedAt"])
                ?? readTrimmedString(card?["updated_at"])
            let note = readTrimmedString(card?["note"])
                ?? readTrimmedString(root["note"])
            return "\(type)|\(cardId ?? "")|\(classId.map(String.init) ?? "")|\(pupilId.map(String.init) ?? "")|\(updatedAt ?? "")|\(note ?? "")"
        }
    }

    static func parseTimeoutEvent(from rawMessage: String) -> ParsedTimeoutEvent? {
        guard let data = rawMessage.data(using: .utf8),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = readTrimmedString(root["type"]),
              timeoutAlertTypes.contains(type) else {
            return nil
        }

        let incident = root["incident"] as? [String: Any]

        let incidentId = readTrimmedString(incident?["id"])
            ?? readTrimmedString(root["incidentId"])
            ?? readTrimmedString(root["id"])

        let classId = readInt(root["classId"])
            ?? readInt(incident?["classId"])
            ?? readInt(incident?["class_id"])

        let sentByTeacherId = readInt(root["sentByTeacherId"])
            ?? readInt(incident?["sentByTeacherId"])
            ?? readInt(incident?["sent_by_teacher_id"])

        let pupilName = readTrimmedString(root["pupilName"])
            ?? readTrimmedString(incident?["pupilName"])
            ?? readTrimmedString(incident?["pupil_name"])

        let className = readTrimmedString(root["className"])
            ?? readTrimmedString(incident?["className"])
            ?? readTrimmedString(incident?["class_name"])

        let resolutionNote = readTrimmedString(root["resolutionNote"])
            ?? readTrimmedString(incident?["resolutionNote"])
            ?? readTrimmedString(incident?["resolution_note"])

        return ParsedTimeoutEvent(
            type: type,
            incidentId: incidentId,
            classId: classId,
            sentByTeacherId: sentByTeacherId,
            pupilName: pupilName,
            className: className,
            resolutionNote: resolutionNote
        )
    }

    static func toAlertIfTargeted(
        event: ParsedTimeoutEvent,
        currentTeacherId: Int?,
        selectedClassId: Int?
    ) -> LiveSyncAlert? {
        let targetsCurrentTeacher = currentTeacherId != nil
            && event.sentByTeacherId != nil
            && event.sentByTeacherId == currentTeacherId
        let targetsActiveClass = selectedClassId != nil
            && event.classId != nil
            && event.classId == selectedClassId

        guard targetsCurrentTeacher || targetsActiveClass else {
            return nil
        }

        let pupilLabel = buildPupilLabel(pupilName: event.pupilName, className: event.className)
        let noteSuffix: String
        if let note = event.resolutionNote, !note.isEmpty {
            noteSuffix = " Notiz: \(note)"
        } else {
            noteSuffix = ""
        }

        switch event.type {
        case "TIMEOUT_NO_SHOW":
            return LiveSyncAlert(
                kind: .noShow,
                incidentId: event.incidentId,
                titlePrefix: "Nicht erschienen:",
                messageBody: "\(pupilLabel) ist nicht in der Lernwerkstatt angekommen.\(noteSuffix)"
            )
        case "TIMEOUT_RESOLVED":
            return LiveSyncAlert(
                kind: .resolved,
                incidentId: event.incidentId,
                titlePrefix: "Rückkehr aus der Lernwerkstatt:",
                messageBody: "\(pupilLabel) ist auf dem Rückweg in die Klasse.\(noteSuffix)"
            )
        case "TIMEOUT_OVERDUE":
            return LiveSyncAlert(
                kind: .overdue,
                incidentId: event.incidentId,
                titlePrefix: "Überfällig:",
                messageBody: "\(pupilLabel) ist noch nicht in der Lernwerkstatt angekommen."
            )
        default:
            return nil
        }
    }

    static func buildPupilLabel(pupilName: String?, className: String?) -> String {
        let cleanPupil = pupilName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanClass = className?.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasPupil = (cleanPupil?.isEmpty == false)
        let hasClass = (cleanClass?.isEmpty == false)
        if hasPupil, hasClass, let p = cleanPupil, let c = cleanClass {
            return "\(p) (Klasse \(c))"
        }
        if hasPupil, let p = cleanPupil {
            return p
        }
        if hasClass, let c = cleanClass {
            return "Schüler*in (Klasse \(c))"
        }
        return "Schüler*in"
    }

    private static func readTrimmedString(_ value: Any?) -> String? {
        guard let str = value as? String else { return nil }
        let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private static func readInt(_ value: Any?) -> Int? {
        if let intVal = value as? Int { return intVal }
        if let num = value as? NSNumber {
            // Avoid interpreting booleans as 0/1
            if CFGetTypeID(num) == CFBooleanGetTypeID() { return nil }
            return num.intValue
        }
        return nil
    }
}

/// Deduplicates identical frames broadcast to both the class room and room `999` (`LW_CLASS_ID`).
final class LiveSyncDeduplicator {
    private let windowSeconds: TimeInterval
    private let clock: () -> Date
    private var seen: [String: Date] = [:]

    init(windowSeconds: TimeInterval = 2.0, clock: @escaping () -> Date = Date.init) {
        self.windowSeconds = windowSeconds
        self.clock = clock
    }

    func isDuplicate(key: String) -> Bool {
        let now = clock()
        seen = seen.filter { $0.value > now }
        if let expiry = seen[key], expiry > now {
            return true
        }
        seen[key] = now.addingTimeInterval(windowSeconds)
        return false
    }

    func clear() {
        seen.removeAll()
    }

    static func key(for event: ParsedTimeoutEvent) -> String {
        if let id = event.incidentId, !id.isEmpty {
            return "\(event.type)|\(id)"
        }
        return "\(event.type)|\(event.classId.map(String.init) ?? "")|\(event.pupilName ?? "")|\(event.resolutionNote ?? "")"
    }

    static func key(for event: ParsedLiveSyncRefreshEvent) -> String {
        event.deduplicationKey
    }
}

/// Routes incoming WebSocket frames through deduplication, alert targeting,
/// and domain classification (timeout, card, or escalation).
final class LiveSyncMessageRouter {
    private let deduplicator: LiveSyncDeduplicator
    private let reconciler: TimeoutNoShowReconciler

    init(
        deduplicator: LiveSyncDeduplicator = LiveSyncDeduplicator(),
        reconciler: TimeoutNoShowReconciler = TimeoutNoShowReconciler()
    ) {
        self.deduplicator = deduplicator
        self.reconciler = reconciler
    }

    func process(
        rawMessage: String,
        currentTeacherId: Int?,
        selectedClassId: Int?
    ) -> LiveSyncRouteResult? {
        guard let refreshEvent = LiveSyncEventParser.parseRefreshEvent(from: rawMessage) else {
            return nil
        }
        if deduplicator.isDuplicate(key: LiveSyncDeduplicator.key(for: refreshEvent)) {
            return nil
        }

        var alert: LiveSyncAlert?
        if let parsed = LiveSyncEventParser.parseTimeoutEvent(from: rawMessage) {
            if parsed.type == "TIMEOUT_NO_SHOW" {
                reconciler.markLiveNoShowAlerted(incidentId: parsed.incidentId)
            }
            alert = LiveSyncEventParser.toAlertIfTargeted(
                event: parsed,
                currentTeacherId: currentTeacherId,
                selectedClassId: selectedClassId
            )
        }

        return LiveSyncRouteResult(domain: refreshEvent.domain, alert: alert)
    }
}

/// Reconciles missed `no_show` transitions when returning to the foreground so brief
/// socket drops never lose a classroom safety alert.
final class TimeoutNoShowReconciler {
    private var seeded = false
    private var lastStatusById: [String: String] = [:]
    private var alertedNoShowIds: Set<String> = []

    func markLiveNoShowAlerted(incidentId: String?) {
        guard let id = incidentId, !id.isEmpty else { return }
        alertedNoShowIds.insert(id)
        lastStatusById[id] = "no_show"
    }

    func reconcile(
        active: [TimeoutIncident],
        history: [TimeoutIncident],
        currentTeacherId: Int?,
        selectedClassId: Int?
    ) -> [LiveSyncAlert] {
        let combined = active + history
        if !seeded {
            for item in combined {
                lastStatusById[item.id] = item.status
                if item.isNoShow {
                    alertedNoShowIds.insert(item.id)
                }
            }
            seeded = true
            return []
        }

        var alerts: [LiveSyncAlert] = []
        for item in combined {
            let previous = lastStatusById[item.id]
            lastStatusById[item.id] = item.status

            if item.isNoShow && previous != "no_show" && !alertedNoShowIds.contains(item.id) {
                alertedNoShowIds.insert(item.id)
                let event = ParsedTimeoutEvent(
                    type: "TIMEOUT_NO_SHOW",
                    incidentId: item.id,
                    classId: item.class_id,
                    sentByTeacherId: item.sent_by_teacher_id,
                    pupilName: item.pupil_name,
                    className: item.class_name,
                    resolutionNote: item.resolution_note
                )
                if let alert = LiveSyncEventParser.toAlertIfTargeted(
                    event: event,
                    currentTeacherId: currentTeacherId,
                    selectedClassId: selectedClassId
                ) {
                    alerts.append(alert)
                }
            }
        }
        return alerts
    }

    func reset() {
        seeded = false
        lastStatusById.removeAll()
        alertedNoShowIds.removeAll()
    }
}

/// Native `URLSessionWebSocketTask` live-sync client for iOS.
@MainActor
final class LiveSyncClient: ObservableObject {
    @Published var currentAlert: LiveSyncAlert?
    @Published private(set) var isConnected = false
    @Published private(set) var timeoutRefreshTick = 0
    @Published private(set) var cardRefreshTick = 0
    @Published private(set) var escalationRefreshTick = 0

    private let api: APIClient
    private let deduplicator: LiveSyncDeduplicator
    private let reconciler: TimeoutNoShowReconciler
    private let router: LiveSyncMessageRouter

    private var socketTask: URLSessionWebSocketTask?
    private var receiveTask: Task<Void, Never>?
    private var pingTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private var autoDismissTask: Task<Void, Never>?

    private var shouldBeConnected = false
    private var reconnectAttempt = 0
    private var currentUser: User?
    private var selectedClassId: Int?
    private var subscribedClassId: Int?

    private let reconnectDelaysSeconds: [Double] = [0.5, 1.0, 2.0, 4.0, 8.0, 15.0]

    init(api: APIClient, deduplicator: LiveSyncDeduplicator = LiveSyncDeduplicator()) {
        let reconciler = TimeoutNoShowReconciler()
        self.api = api
        self.deduplicator = deduplicator
        self.reconciler = reconciler
        self.router = LiveSyncMessageRouter(deduplicator: deduplicator, reconciler: reconciler)
    }

    func start(user: User, selectedClassId: Int?) {
        self.currentUser = user
        self.selectedClassId = selectedClassId
        // Read-only "Ansehen als" sessions and offline demo mode must never open /ws.
        if user.viewAs == true || api.isDemoMode {
            stop()
            return
        }
        shouldBeConnected = true
        if socketTask == nil {
            openConnection()
        } else {
            syncClassSubscription()
        }
    }

    func updateSelectedClass(_ classId: Int?) {
        guard selectedClassId != classId else { return }
        selectedClassId = classId
        syncClassSubscription()
    }

    func stop() {
        shouldBeConnected = false
        reconnectTask?.cancel()
        reconnectTask = nil
        pingTask?.cancel()
        pingTask = nil
        receiveTask?.cancel()
        receiveTask = nil
        reconnectAttempt = 0
        subscribedClassId = nil
        isConnected = false
        socketTask?.cancel(with: .normalClosure, reason: nil)
        socketTask = nil
    }

    func dismissAlert() {
        autoDismissTask?.cancel()
        autoDismissTask = nil
        currentAlert = nil
    }

    func reconcileMissedNoShows(user: User, selectedClassId: Int?) async {
        guard user.viewAs != true, !api.isDemoMode else { return }
        do {
            let active = try await api.getActiveTimeouts()
            let history = (try? await api.getTimeoutHistory()) ?? []
            let missed = reconciler.reconcile(
                active: active,
                history: history,
                currentTeacherId: user.teacherId,
                selectedClassId: selectedClassId
            )
            if let latest = missed.last {
                showAlert(latest)
            }
        } catch {
            // Transient network error: preserve last-known state
        }
    }

    private func openConnection() {
        guard shouldBeConnected,
              let user = currentUser,
              user.viewAs != true,
              !api.isDemoMode else { return }

        reconnectTask?.cancel()
        reconnectTask = nil
        pingTask?.cancel()
        pingTask = nil
        receiveTask?.cancel()
        receiveTask = nil
        socketTask?.cancel(with: .normalClosure, reason: nil)
        socketTask = nil

        guard let task = api.createWebSocketTask() else { return }
        socketTask = task
        task.resume()
        isConnected = true
        reconnectAttempt = 0

        sendSubscribe(on: task, classId: LiveSyncConstants.lwClassId)
        if let cid = selectedClassId, cid != LiveSyncConstants.lwClassId {
            sendSubscribe(on: task, classId: cid)
            subscribedClassId = cid
        } else {
            subscribedClassId = nil
        }

        startReceiveLoop(for: task)
        startPingLoop(for: task)
    }

    private func startReceiveLoop(for task: URLSessionWebSocketTask) {
        receiveTask = Task { [weak self] in
            while !Task.isCancelled {
                do {
                    let message = try await task.receive()
                    guard let self, self.socketTask === task else { return }
                    switch message {
                    case .string(let text):
                        self.handleMessage(text)
                    case .data(let data):
                        if let text = String(data: data, encoding: .utf8) {
                            self.handleMessage(text)
                        }
                    @unknown default:
                        break
                    }
                } catch {
                    guard let self, self.socketTask === task else { return }
                    self.handleDisconnect(closeCode: task.closeCode)
                    return
                }
            }
        }
    }

    private func startPingLoop(for task: URLSessionWebSocketTask) {
        pingTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(25))
                guard !Task.isCancelled, let self, self.socketTask === task else { return }
                task.sendPing { [weak self] error in
                    if error != nil {
                        Task { @MainActor [weak self] in
                            guard let self, self.socketTask === task else { return }
                            self.handleDisconnect(closeCode: task.closeCode)
                        }
                    }
                }
            }
        }
    }

    private func handleDisconnect(closeCode: URLSessionWebSocketTask.CloseCode) {
        pingTask?.cancel()
        pingTask = nil
        receiveTask?.cancel()
        receiveTask = nil
        socketTask = nil
        isConnected = false
        subscribedClassId = nil

        // 1008 = policyViolation (viewAs, unauthenticated, session expired, etc.) -> do not retry.
        if shouldBeConnected && closeCode != .normalClosure && closeCode != .policyViolation {
            scheduleReconnect()
        }
    }

    private func scheduleReconnect() {
        guard shouldBeConnected, reconnectTask == nil else { return }
        let idx = min(reconnectAttempt, reconnectDelaysSeconds.count - 1)
        let delaySeconds = reconnectDelaysSeconds[idx]
        reconnectAttempt += 1
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delaySeconds))
            guard !Task.isCancelled, let self else { return }
            self.reconnectTask = nil
            if self.shouldBeConnected {
                self.openConnection()
            }
        }
    }

    private func syncClassSubscription() {
        guard let task = socketTask, isConnected else { return }
        let previous = subscribedClassId
        let next = selectedClassId
        guard previous != next else { return }
        if let prev = previous, prev != LiveSyncConstants.lwClassId {
            sendUnsubscribe(on: task, classId: prev)
        }
        if let cid = next, cid != LiveSyncConstants.lwClassId {
            sendSubscribe(on: task, classId: cid)
            subscribedClassId = cid
        } else {
            subscribedClassId = nil
        }
    }

    private func sendSubscribe(on task: URLSessionWebSocketTask, classId: Int) {
        sendEnvelope(on: task, type: "SUBSCRIBE_CLASS", classId: classId)
    }

    private func sendUnsubscribe(on task: URLSessionWebSocketTask, classId: Int) {
        sendEnvelope(on: task, type: "UNSUBSCRIBE_CLASS", classId: classId)
    }

    private func sendEnvelope(on task: URLSessionWebSocketTask, type: String, classId: Int) {
        let payload: [String: Any] = [
            "type": type,
            "payload": ["classId": classId]
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let text = String(data: data, encoding: .utf8) else { return }
        task.send(.string(text)) { _ in }
    }

    func handleMessage(_ text: String) {
        guard let result = router.process(
            rawMessage: text,
            currentTeacherId: currentUser?.teacherId,
            selectedClassId: selectedClassId
        ) else {
            return
        }

        if let alert = result.alert {
            showAlert(alert)
        }

        switch result.domain {
        case .timeout:
            timeoutRefreshTick += 1
        case .card:
            cardRefreshTick += 1
        case .escalation:
            escalationRefreshTick += 1
        }
    }

    private func showAlert(_ alert: LiveSyncAlert) {
        currentAlert = alert
        switch alert.kind {
        case .noShow:
            Haptics.notify(.error)
        case .resolved:
            Haptics.notify(.success)
        case .overdue:
            Haptics.notify(.warning)
        }
        autoDismissTask?.cancel()
        let dismissAfter: Double = alert.kind == .noShow ? 20.0 : 12.0
        autoDismissTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(dismissAfter))
            guard !Task.isCancelled, let self else { return }
            if self.currentAlert?.id == alert.id {
                self.currentAlert = nil
            }
        }
    }
}
