import Foundation
import SwiftUI

// MARK: - Auth & User

struct User: Codable, Identifiable, Equatable {
    let id: String
    let username: String
    let role: String
    let teacherId: Int?
    let teacher: TeacherInfo?
    var mustChangePassword: Bool?
    var viewAs: Bool?
    var actUsername: String?
    /// True when the server allows the school-wide "Alle Klassen" behaviour view.
    var schoolWideBehaviour: Bool?
    var email: String? = nil
    var hasRecoveryEmail: Bool? = nil
    var webuntisAutoSyncCards: Bool? = nil

    var displayName: String {
        teacher?.fullName ?? username
    }

    var shortBadge: String {
        teacher?.shortName ?? username.uppercased()
    }

    /// School leadership = Schulleitung (SLC, MED) plus the system administrator.
    /// Mirrors `client/src/app/helpers.ts` (`isSchoolLeadershipUser`) and
    /// `server/src/lib/guards.ts` (`isSchoolLeader`).
    var isSchoolLeadership: Bool {
        if role == "pupil" { return false }
        if role == "admin" { return true }
        let teacherShort = teacher?.shortName
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .uppercased()
        return teacherShort == "MED" || teacherShort == "SLC"
    }
}

struct TeacherInfo: Codable, Equatable {
    let id: Int
    let shortName: String
    let fullName: String
}

struct LoginResponse: Codable {
    let user: User
    let expiresAt: String?
}

struct MeResponse: Decodable {
    let user: User

    private enum CodingKeys: String, CodingKey {
        case user
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let wrapped = try container.decodeIfPresent(User.self, forKey: .user) {
            self.user = wrapped
        } else {
            self.user = try User(from: decoder)
        }
    }
}

struct PasswordChangeResponse: Codable {
    let success: Bool
    let user: User?
}

struct PasswordResetStatusResponse: Codable {
    let enabled: Bool
}

struct PasswordResetNoticeResponse: Codable {
    let success: Bool?
    let notice: String?
}

struct APIErrorPayload: Codable {
    let error: String?
    let code: String?
}

// MARK: - Classes & Timetable

struct SubjectAssignment: Codable, Hashable {
    let code: String
    let name: String
    let isCoreSmile: Bool?
    let hours: Int?
}

struct SchoolClass: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let grade: Int?
    let headTeacher1: String?
    let headTeacher2: String?
    let canAccessRaster: Bool?
    let canRate: Bool?
    let isKv: Bool?
    let mySubjects: [SubjectAssignment]?
}

struct PeriodInfo: Codable, Equatable {
    let period: Int
    let start: String
    let end: String
    let label: String?
}

struct TimetableLesson: Codable, Identifiable, Equatable {
    let id: Int
    let classId: Int
    let className: String
    let teacherId: Int
    let teacherShort: String
    let subjectCode: String
    let subjectName: String
    let room: String?
    let dayOfWeek: Int
    let period: Int
}

struct TimetableResponse: Codable {
    let isTeacher: Bool
    let dayOfWeek: Int
    let period: Int
    let periodInfo: PeriodInfo?
    let isSchoolHours: Bool
    let currentLesson: TimetableLesson?
    let nextLesson: TimetableLesson?
    let todayLessons: [TimetableLesson]
    let weekLessonsCount: Int
}

// MARK: - Pupils, Evaluations & Cards

enum AssessmentRank: String, Codable, CaseIterable {
    case meister = "Meister"
    case geselle = "Geselle"
    case lehrling = "Lehrling"
    case ausstehend = "Ausstehend"

    var color: Color {
        switch self {
        case .meister: return Color(red: 0.96, green: 0.62, blue: 0.04) // Amber
        case .geselle: return Color(red: 0.23, green: 0.51, blue: 0.96) // Blue
        case .lehrling: return Color(red: 0.96, green: 0.25, blue: 0.37) // Rose
        case .ausstehend: return Color(red: 0.45, green: 0.50, blue: 0.58) // Slate
        }
    }

    func demoted(by steps: Int) -> AssessmentRank {
        guard steps > 0 else { return self }
        switch self {
        case .meister:
            return steps == 1 ? .geselle : .lehrling
        case .geselle:
            return .lehrling
        case .lehrling, .ausstehend:
            return self
        }
    }
}

struct EvaluationItem: Codable, Identifiable, Equatable {
    let id: String
    let evaluationId: String
    let criterionId: String
    let itemKey: String
    let rating: String
    let version: Int
}

struct Evaluation: Codable, Identifiable, Equatable {
    let id: String
    let roundId: String
    let pupilId: Int
    let classId: Int
    let subjectCode: String
    let teacherId: Int
    let proposedStatus: String?
    let nextStep: String?
    let comment: String?
    let isSubmitted: Bool?
    let items: [EvaluationItem]?
}

struct BehaviorCard: Codable, Identifiable, Equatable {
    let id: String
    let pupilId: Int
    let classId: Int
    let teacherId: Int
    let cardType: String
    let note: String?
    let createdAt: String
    let revokedAt: String?
}

struct PupilWithData: Codable, Identifiable, Equatable {
    let id: Int
    let classId: Int
    let fullName: String
    let isArchived: Bool?
    let evaluations: [Evaluation]?
    let cards: [BehaviorCard]?
    let greenCardCount: Int?
    let yellowCardCount: Int?
    let redCardCount: Int?
    let rankDemotionSteps: Int?
    let finalRank: String?

    /// Computes the pupil's effective competence rank (finalRank or majority vote, with card demotions applied).
    func effectiveRank(forSubject subjectCode: String? = nil) -> AssessmentRank {
        let demotions = rankDemotionSteps ?? 0

        if let subject = subjectCode?.uppercased(), !subject.isEmpty,
           let eval = evaluations?.first(where: { $0.subjectCode.uppercased() == subject }),
           let status = eval.proposedStatus,
           let rank = AssessmentRank(rawValue: status) {
            return rank.demoted(by: demotions)
        }

        if let finalRank = finalRank, let rank = AssessmentRank(rawValue: finalRank) {
            return rank.demoted(by: demotions)
        }

        let votes = (evaluations ?? []).compactMap { $0.proposedStatus }
        guard !votes.isEmpty else { return .ausstehend }

        var counts: [String: Int] = [:]
        for v in votes { counts[v, default: 0] += 1 }
        if let best = counts.max(by: { $0.value < $1.value })?.key,
           let rank = AssessmentRank(rawValue: best) {
            return rank.demoted(by: demotions)
        }
        return .ausstehend
    }
}

struct ClassPupilsResponse: Codable {
    let pupils: [PupilWithData]
    let canAccessRaster: Bool?
    let canRate: Bool?
    let isKv: Bool?
    let mySubjects: [SubjectAssignment]?
    let submissionDeadline: String?
    let isLockedByConference: Bool?
}

// MARK: - School-wide Behaviour Overview ("Alle Klassen")

struct BehaviorOverviewCounts: Codable, Equatable {
    let green: Int
    let yellow: Int
    let red: Int
    let timeout: Int
    let cooldown: Int
}

struct BehaviorOverviewStage: Codable, Equatable {
    let level: Int
    let title: String
    let type: String
    let behaviorGrade: String
}

struct BehaviorOverviewIncident: Codable, Identifiable, Equatable {
    let id: String
    let kind: String
    let sentAt: String
    let taskAssignment: String

    var isCooldown: Bool {
        kind == "cooldown"
    }
}

struct BehaviorOverviewPupil: Codable, Identifiable, Equatable {
    let id: Int
    let fullName: String
    let classId: Int
    let className: String
    let grade: Int
    let rank: String?
    let stage: BehaviorOverviewStage?
    let counts: BehaviorOverviewCounts
    let activeIncident: BehaviorOverviewIncident?
    let canRecord: Bool
}

struct BehaviorOverview: Codable {
    let schoolWide: Bool
    let classes: [StatClassOption]
    let pupils: [BehaviorOverviewPupil]
}

extension PupilWithData {
    /// Minimal snapshot the shared action sheet needs when the pupil comes from the
    /// school-wide behaviour overview instead of a class roster.
    init(overviewPupil: BehaviorOverviewPupil) {
        self.init(
            id: overviewPupil.id,
            classId: overviewPupil.classId,
            fullName: overviewPupil.fullName,
            isArchived: false,
            evaluations: nil,
            cards: nil,
            greenCardCount: overviewPupil.counts.green,
            yellowCardCount: overviewPupil.counts.yellow,
            redCardCount: overviewPupil.counts.red,
            rankDemotionSteps: nil,
            finalRank: overviewPupil.rank
        )
    }
}

// MARK: - Class Cards & Timeouts (Schulalltag & Lernwerkstatt)

struct ClassCardItem: Codable, Identifiable, Equatable {
    let id: String
    let pupil_id: Int
    let class_id: Int
    let teacher_id: Int?
    let teacher_short: String?
    let teacher_name: String?
    let card_type: String // "green" | "yellow" | "red" | "cooldown"
    let tag_id: String?
    let tag_label: String?
    let note: String?
    let created_at: String

    var tagId: String? { tag_id }
    var tagLabel: String? { tag_label }

    enum CodingKeys: String, CodingKey {
        case id
        case pupil_id
        case class_id
        case teacher_id
        case teacher_short
        case teacher_name
        case card_type
        case tag_id
        case tag_label
        case note
        case created_at
    }

    init(
        id: String,
        pupil_id: Int,
        class_id: Int,
        teacher_id: Int?,
        teacher_short: String?,
        teacher_name: String?,
        card_type: String,
        tag_id: String? = nil,
        tag_label: String? = nil,
        note: String?,
        created_at: String
    ) {
        self.id = id
        self.pupil_id = pupil_id
        self.class_id = class_id
        self.teacher_id = teacher_id
        self.teacher_short = teacher_short
        self.teacher_name = teacher_name
        self.card_type = card_type
        self.tag_id = tag_id
        self.tag_label = tag_label
        self.note = note
        self.created_at = created_at
    }
}

struct TimeoutIncident: Codable, Identifiable, Equatable {
    let id: String
    let pupil_id: Int
    let class_id: Int
    let sent_by_teacher_id: Int?
    let sent_at: String
    let recorded_at: String?
    let retroactive: Bool?
    let task_assignment: String
    let tag_id: String?
    let tag_label: String?
    let kind: String? // "timeout" | "cooldown"
    let status: String // "active" | "resolved" | "no_show"
    let arrived_at: String?
    let checked_in_by: Int?
    let checked_in_by_short: String?
    let pupil_name: String?
    let class_name: String?
    let sent_by_short: String?
    let sent_by_name: String?
    let resolved_at: String?
    let resolution_note: String?

    var isCooldown: Bool {
        kind == "cooldown"
    }

    var isArrived: Bool {
        guard let arrived = arrived_at else { return false }
        return !arrived.isEmpty
    }

    var isNoShow: Bool {
        status == "no_show"
    }

    var statusBadgeLabel: String {
        if isNoShow { return "Nicht erschienen" }
        if status == "active" { return "Aktiv" }
        return "Erledigt"
    }

    var statusBadgeColor: Color {
        if isNoShow { return .red }
        if status == "active" { return .orange }
        return .green
    }
}

struct TimeoutHistoryPage: Codable, Equatable {
    let items: [TimeoutIncident]
    let total: Int
    let limit: Int
    let offset: Int
    let hasMore: Bool
}

// MARK: - School-Wide Behavior Tags & Bulk Cards

struct BehaviorTag: Codable, Identifiable, Equatable {
    let id: String
    let targetType: String // "green" | "yellow" | "red" | "timeout" | "cooldown" | "stage_action"
    let label: String
    let isActive: Bool
    let sortOrder: Int
}

struct BehaviorTagsResponse: Codable, Equatable {
    let tags: [BehaviorTag]
}

struct BulkCardTarget: Codable, Equatable {
    let pupilId: Int
    let classId: Int
}

struct BulkCreatedCard: Codable, Identifiable, Equatable {
    let id: String
    let pupilId: Int
    let classId: Int
    let cardType: String
    let tagId: String?
    let tagLabel: String?
    let note: String?
}

struct BulkCardsResponse: Codable, Equatable {
    let cards: [BulkCreatedCard]
    let alertTriggered: Bool?
    let alertPupilIds: [Int]?

    var count: Int { cards.count }
}

// MARK: - Schulstatistik (Minimalistic Factual Dashboard)

struct CardsSummaryTotals: Codable, Equatable {
    let green: Int
    let yellow: Int
    let red: Int
    let cooldown: Int
    let timeout: Int
    let total: Int
}

struct IncidentByDayOfWeek: Codable, Identifiable, Equatable {
    var id: Int { day }
    let day: Int
    let dayName: String
    let count: Int
}

struct IncidentByPeriod: Codable, Identifiable, Equatable {
    var id: Int { period }
    let period: Int
    let label: String
    let time: String
    let count: Int
}

struct CardsSummary: Codable, Equatable {
    let totals: CardsSummaryTotals
    let incidentsByDayOfWeek: [IncidentByDayOfWeek]
    let incidentsByPeriod: [IncidentByPeriod]
}

struct ClassBreakdownItem: Codable, Identifiable, Equatable {
    var id: Int { classId }
    let classId: Int
    let className: String
    let grade: Int
    let pupilCount: Int
    let green: Int
    let yellow: Int
    let red: Int
    let cooldown: Int
    let timeout: Int
    let totalCards: Int
    let totalIncidents: Int
}

struct PupilCardStat: Codable, Identifiable, Equatable {
    let id: Int
    let fullName: String
    let classId: Int
    let className: String
    let grade: Int
    let green: Int
    let yellow: Int
    let red: Int
    let timeout: Int
    let cooldown: Int
    let total: Int
}

struct StatClassOption: Codable, Identifiable, Equatable {
    let id: Int
    let name: String
    let grade: Int
}

struct StatisticsResponse: Codable {
    let classes: [StatClassOption]
    let cardsSummary: CardsSummary?
    let classBreakdown: [ClassBreakdownItem]?
    let pupilCardStats: [PupilCardStat]?
}

// MARK: - Pupil Behavior Profile

struct BehaviorStageInfo: Codable, Equatable {
    let level: Int
    let title: String
    let type: String
    let description: String
    let thresholdLabel: String
    let defaultGrade: String
}

struct BehaviorStageStats: Codable, Equatable {
    let greenCount: Int
    let yellowCount: Int
    let redCount: Int
    let timeoutCount: Int
}

struct PupilStageCalculation: Codable, Equatable {
    let currentStage: Int
    let positiveStage: Int
    let consequenceStage: Int
    let stageInfo: BehaviorStageInfo
    let behaviorGrade: String
    let stats: BehaviorStageStats
}

struct PupilBehaviorActionItem: Codable, Identifiable, Equatable {
    let id: String
    let stage_level: Int
    let stage_title: String
    let status: String
    let action_date: String?
    let notes: String?
    let teacher_short: String?
    let teacher_name: String?
    let created_at: String?
}

struct PupilBehaviorProfileSummary: Codable, Equatable {
    let id: Int
    let fullName: String
    let classId: Int
    let className: String
    let currentRank: String
}

struct PupilBehaviorProfile: Codable, Equatable {
    let pupil: PupilBehaviorProfileSummary
    let calculation: PupilStageCalculation
    let actions: [PupilBehaviorActionItem]?
}

// MARK: - WebUntis Absences

struct WebUntisAbsenceItem: Codable, Identifiable, Equatable, Sendable {
    let id: Int
    let studentId: Int
    let studentName: String?
    let classId: Int?
    let className: String?
    let startTime: String?
    let endTime: String?
    let startDate: String?
    let endDate: String?
    let reason: String?
    let excused: Bool
    let text: String?

    init(
        id: Int,
        studentId: Int,
        studentName: String? = nil,
        classId: Int? = nil,
        className: String? = nil,
        startTime: String? = nil,
        endTime: String? = nil,
        startDate: String? = nil,
        endDate: String? = nil,
        reason: String? = nil,
        excused: Bool = false,
        text: String? = nil
    ) {
        self.id = id
        self.studentId = studentId
        self.studentName = studentName
        self.classId = classId
        self.className = className
        self.startTime = startTime
        self.endTime = endTime
        self.startDate = startDate
        self.endDate = endDate
        self.reason = reason
        self.excused = excused
        self.text = text
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case studentId
        case studentName
        case classId
        case className
        case startTime
        case endTime
        case startDate
        case endDate
        case reason
        case excused
        case text
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try container.decode(Int.self, forKey: .id)
        self.studentId = try container.decode(Int.self, forKey: .studentId)
        self.studentName = try container.decodeIfPresent(String.self, forKey: .studentName)
        self.classId = try container.decodeIfPresent(Int.self, forKey: .classId)
        self.className = try container.decodeIfPresent(String.self, forKey: .className)
        self.startTime = try container.decodeIfPresent(String.self, forKey: .startTime)
        self.endTime = try container.decodeIfPresent(String.self, forKey: .endTime)
        self.startDate = try container.decodeIfPresent(String.self, forKey: .startDate)
        self.endDate = try container.decodeIfPresent(String.self, forKey: .endDate)
        self.reason = try container.decodeIfPresent(String.self, forKey: .reason)
        self.excused = try container.decodeIfPresent(Bool.self, forKey: .excused) ?? false
        self.text = try container.decodeIfPresent(String.self, forKey: .text)
    }
}

struct WebUntisAbsencesResponse: Codable, Equatable, Sendable {
    let absences: [WebUntisAbsenceItem]

    init(absences: [WebUntisAbsenceItem] = []) {
        self.absences = absences
    }
}

enum ClassAbsencesStatus: Equatable, Sendable {
    case idle
    case loading
    case loaded
    case disconnected
    case unavailable
}

struct ActivePupilAbsence: Equatable, Sendable {
    let studentId: Int
    let absence: WebUntisAbsenceItem
    let timeRangeLabel: String?
    let excused: Bool
    let reason: String?

    var pillDetails: String {
        var parts: [String] = []
        if let timeRangeLabel, !timeRangeLabel.isEmpty {
            parts.append(timeRangeLabel)
        }
        parts.append(excused ? "Entschuldigt" : "Unentschuldigt")
        return parts.joined(separator: " · ")
    }

    var pillLabel: String {
        let details = pillDetails
        return details.isEmpty ? "Abwesend" : "Abwesend · \(details)"
    }
}

// MARK: - Timeout Escalations (Schulleitung)

enum EscalationStatus: String, Codable, CaseIterable, Equatable {
    case open = "open"
    case contactPending = "contact_pending"
    case scheduled = "scheduled"
    case completed = "completed"
}

enum EscalationContactChannel: String, Codable, CaseIterable, Identifiable, Equatable {
    case phone = "phone"
    case email = "email"
    case inPerson = "in_person"
    case other = "other"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .phone: return "Telefon"
        case .email: return "E-Mail"
        case .inPerson: return "Persönlich"
        case .other: return "Sonstiges"
        }
    }
}

struct EscalationTimeoutHistoryRow: Codable, Identifiable, Equatable {
    let id: String
    let pupilId: Int?
    let sentAt: String
    let taskAssignment: String
    let status: String
    let resolvedAt: String?
    let sentByShort: String?
}

struct TimeoutEscalationItem: Codable, Identifiable, Equatable {
    let id: String?
    let pupilId: Int
    let pupilName: String
    let classId: Int?
    let className: String
    let milestoneCount: Int
    let totalTimeouts: Int
    let status: String?
    let handledAt: String?
    let handledByShort: String?
    let handledByName: String?
    let notes: String?
    let parentContactedAt: String?
    let contactChannel: String?
    let contactAttempts: Int?
    let scheduledFor: String?
    let completedAt: String?
    let reopenedAt: String?
    let reopenedBy: Int?
    let reopenedByShort: String?
    let reopenReason: String?
    let updatedAt: String?
    let timeoutsHistory: [EscalationTimeoutHistoryRow]?

    /// Stable identifier matching web `pupilId-milestoneCount` (`id` is nil before first save).
    var stableKey: String { "\(pupilId)-\(milestoneCount)" }
    var resolvedStatus: EscalationStatus {
        EscalationStatus(rawValue: status ?? "open") ?? .open
    }
    var resolvedContactChannel: EscalationContactChannel? {
        guard let raw = contactChannel else { return nil }
        return EscalationContactChannel(rawValue: raw)
    }
    var resolvedAttempts: Int { contactAttempts ?? 0 }
}

extension TimeoutEscalationItem {
    var idForList: String { stableKey }
}

struct TimeoutEscalationsResponse: Codable, Equatable {
    let pendingEscalations: [TimeoutEscalationItem]
    let handledEscalations: [TimeoutEscalationItem]
    let totalPendingCount: Int
}

struct UpdateTimeoutEscalationRequest: Equatable {
    let pupilId: Int
    let milestoneCount: Int
    var status: EscalationStatus? = nil
    var contactChannel: EscalationContactChannel? = nil
    var includeContactChannel: Bool = false
    var parentContactedAt: String? = nil
    var includeParentContactedAt: Bool = false
    var logContactAttempt: Bool? = nil
    var contactAttempts: Int? = nil
    var scheduledFor: String? = nil
    var includeScheduledFor: Bool = false
    var notes: String? = nil
    var includeNotes: Bool = false
    var reopenReason: String? = nil
    var includeReopenReason: Bool = false
}

struct AcknowledgeTimeoutEscalationRequest: Equatable {
    let pupilId: Int
    let milestoneCount: Int
    var notes: String? = nil
    var contactChannel: EscalationContactChannel? = nil
    var scheduledFor: String? = nil
    var parentContactedAt: String? = nil
}

struct EscalationMutationResponse: Codable, Equatable {
    let success: Bool?
}

enum EscalationLimits {
    static let maxNotesLength = 2000
    static let maxReopenReasonLength = 1000
}

// MARK: - Account Settings (WebUntis, Outbox, Notifications, Recovery Email)

struct RecoveryEmailResponse: Codable, Equatable {
    let success: Bool?
    let user: User?
}

struct SimpleSuccessResponse: Codable, Equatable {
    let success: Bool?
}

struct WebUntisStatusResponse: Codable, Equatable {
    let connected: Bool
    let environment: String?
    let server: String?
    let school: String?
    let account: String?
    let teacherShort: String?
    let error: String?
}

struct WebUntisLinkedAccount: Codable, Equatable {
    let username: String
    let teacherShort: String?
    let school: String?
    let server: String?
    let authMethod: String?
    let lastVerifiedAt: String?
}

struct WebUntisAccountResponse: Codable, Equatable {
    let connected: Bool
    let account: WebUntisLinkedAccount?
}

struct WebUntisConnectResponse: Codable, Equatable {
    let success: Bool?
    let teacherShort: String?
    let teacherName: String?
    let personId: Int?
}

struct WebUntisAutoSyncResponse: Codable, Equatable {
    let success: Bool?
    let webuntisAutoSyncCards: Bool
}

struct WebUntisOutboxItem: Codable, Identifiable, Equatable {
    let id: String
    let kind: String?
    let status: String
    let attempts: Int
    let maxAttempts: Int
    let lastError: String?
    let nextAttemptAt: String?
    let createdAt: String?
    let date: String?
    let time: String?
    let eventKind: String?
    let text: String?
    let pupilName: String?
    let className: String?
    let canRetry: Bool
    let deliveryMode: String?
}

struct WebUntisOutboxResponse: Codable, Equatable {
    let items: [WebUntisOutboxItem]
    let pendingCount: Int
    let failedCount: Int
    let canRetryAny: Bool
    let serviceAccountAvailable: Bool

    static let empty = WebUntisOutboxResponse(
        items: [],
        pendingCount: 0,
        failedCount: 0,
        canRetryAny: false,
        serviceAccountAvailable: false
    )
}

struct WebUntisOutboxRetryAllResponse: Codable, Equatable {
    let success: Bool?
    let queued: Bool?
    let requeued: Int
}

struct WebUntisOutboxRetryOneResult: Codable, Equatable {
    let processed: Int?
    let succeeded: Int?
    let failed: Int?
}

struct WebUntisOutboxRetryOneResponse: Codable, Equatable {
    let success: Bool?
    let requeued: Int?
    let result: WebUntisOutboxRetryOneResult?
}

struct WebUntisOutboxDeleteResponse: Codable, Equatable {
    let success: Bool?
    let deleted: Int
}

struct NotificationClassSubscription: Codable, Identifiable, Equatable {
    let classId: Int
    let className: String
    var green: Bool
    var yellow: Bool
    var red: Bool
    var timeout: Bool
    var cooldown: Bool
    var weeklyDigest: Bool

    var id: Int { classId }

    var hasAnyFlag: Bool {
        green || yellow || red || timeout || cooldown || weeklyDigest
    }
}

struct NotificationPreferencesResponse: Codable, Equatable {
    let email: String
    let classes: [NotificationClassSubscription]
}

