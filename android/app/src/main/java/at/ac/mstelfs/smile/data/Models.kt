package at.ac.mstelfs.smile.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// MARK: - Auth & User

@Serializable
data class User(
    val id: String,
    val username: String,
    val role: String,
    val teacherId: Int? = null,
    val teacher: TeacherInfo? = null,
    val mustChangePassword: Boolean? = null,
    val viewAs: Boolean? = null,
    val actUsername: String? = null,
    /// True when the server allows the school-wide "Alle Klassen" behaviour view.
    val schoolWideBehaviour: Boolean? = null,
    val email: String? = null,
    val hasRecoveryEmail: Boolean? = null,
    val webuntisAutoSyncCards: Boolean? = null,
) {
    val displayName: String get() = teacher?.fullName ?: username
    val shortBadge: String get() = teacher?.shortName ?: username.uppercase()

    /**
     * School leadership = Schulleitung (SLC, MED) plus the system administrator.
     * Mirrors `client/src/app/helpers.ts` (`isSchoolLeadershipUser`) and
     * `server/src/lib/guards.ts` (`isSchoolLeader`).
     */
    val isSchoolLeadership: Boolean
        get() {
            if (role == "pupil") return false
            if (role == "admin") return true
            val teacherShort = teacher?.shortName?.trim()?.uppercase()
            return teacherShort == "MED" || teacherShort == "SLC"
        }
}

@Serializable
data class TeacherInfo(
    val id: Int,
    val shortName: String,
    val fullName: String,
)

@Serializable
data class LoginResponse(
    val user: User,
    val expiresAt: String? = null,
)

@Serializable
data class PasswordChangeResponse(
    val success: Boolean,
    val user: User? = null,
)

@Serializable
data class PasswordResetStatusResponse(
    val enabled: Boolean = false,
)

@Serializable
data class PasswordResetNoticeResponse(
    val success: Boolean = false,
    val notice: String? = null,
)

@Serializable
data class APIErrorPayload(
    val error: String? = null,
    val code: String? = null,
)

// MARK: - Classes & Timetable

@Serializable
data class SubjectAssignment(
    val code: String,
    val name: String,
    val isCoreSmile: Boolean? = null,
    val hours: Int? = null,
)

@Serializable
data class SchoolClass(
    val id: Int,
    val name: String,
    val grade: Int? = null,
    val headTeacher1: String? = null,
    val headTeacher2: String? = null,
    val canAccessRaster: Boolean? = null,
    val canRate: Boolean? = null,
    val isKv: Boolean? = null,
    val mySubjects: List<SubjectAssignment>? = null,
)

@Serializable
data class PeriodInfo(
    val period: Int,
    val start: String,
    val end: String,
    val label: String? = null,
)

@Serializable
data class TimetableLesson(
    val id: Int,
    val classId: Int,
    val className: String,
    val teacherId: Int,
    val teacherShort: String,
    val subjectCode: String,
    val subjectName: String,
    val room: String? = null,
    val dayOfWeek: Int,
    val period: Int,
)

@Serializable
data class TimetableResponse(
    val isTeacher: Boolean,
    val dayOfWeek: Int,
    val period: Int,
    val periodInfo: PeriodInfo? = null,
    val isSchoolHours: Boolean,
    val currentLesson: TimetableLesson? = null,
    val nextLesson: TimetableLesson? = null,
    val todayLessons: List<TimetableLesson> = emptyList(),
    val weekLessonsCount: Int,
)

// MARK: - Pupils, Evaluations & Cards

@Serializable
enum class AssessmentRank(val value: String) {
    @SerialName("Meister") Meister("Meister"),
    @SerialName("Geselle") Geselle("Geselle"),
    @SerialName("Lehrling") Lehrling("Lehrling"),
    @SerialName("Ausstehend") Ausstehend("Ausstehend");

    fun demoted(by: Int): AssessmentRank {
        if (by <= 0) return this
        return when (this) {
            Meister -> if (by == 1) Geselle else Lehrling
            Geselle -> Lehrling
            Lehrling, Ausstehend -> this
        }
    }

    companion object {
        fun fromValue(v: String?): AssessmentRank? =
            entries.firstOrNull { it.value.equals(v, ignoreCase = true) }
    }
}

@Serializable
data class EvaluationItem(
    val id: String,
    val evaluationId: String,
    val criterionId: String,
    val itemKey: String,
    val rating: String,
    val version: Int,
)

@Serializable
data class Evaluation(
    val id: String,
    val roundId: String,
    val pupilId: Int,
    val classId: Int,
    val subjectCode: String,
    val teacherId: Int,
    val proposedStatus: String? = null,
    val nextStep: String? = null,
    val comment: String? = null,
    val isSubmitted: Boolean? = null,
    val items: List<EvaluationItem>? = null,
)

@Serializable
data class BehaviorCard(
    val id: String,
    val pupilId: Int,
    val classId: Int,
    val teacherId: Int,
    val cardType: String,
    val note: String? = null,
    val createdAt: String,
    val revokedAt: String? = null,
)

@Serializable
data class PupilWithData(
    val id: Int,
    val classId: Int,
    val fullName: String,
    val isArchived: Boolean? = null,
    val evaluations: List<Evaluation>? = null,
    val cards: List<BehaviorCard>? = null,
    val greenCardCount: Int? = null,
    val yellowCardCount: Int? = null,
    val redCardCount: Int? = null,
    val rankDemotionSteps: Int? = null,
    val finalRank: String? = null,
) {
    /// Computes the pupil's effective competence rank (finalRank or majority vote,
    /// with card demotions applied).
    fun effectiveRank(subjectCode: String? = null): AssessmentRank {
        val demotions = rankDemotionSteps ?: 0

        if (!subjectCode.isNullOrEmpty()) {
            evaluations?.firstOrNull {
                it.subjectCode.uppercase() == subjectCode.uppercase()
            }?.proposedStatus?.let { status ->
                AssessmentRank.fromValue(status)?.let { return it.demoted(demotions) }
            }
        }

        finalRank?.let { fr ->
            AssessmentRank.fromValue(fr)?.let { return it.demoted(demotions) }
        }

        val votes = evaluations.orEmpty().mapNotNull { it.proposedStatus }
        if (votes.isEmpty()) return AssessmentRank.Ausstehend

        val best = votes.groupingBy { it }.eachCount().maxByOrNull { it.value }?.key
        return AssessmentRank.fromValue(best)?.demoted(demotions) ?: AssessmentRank.Ausstehend
    }
}

@Serializable
data class ClassPupilsResponse(
    val pupils: List<PupilWithData>,
    val canAccessRaster: Boolean? = null,
    val canRate: Boolean? = null,
    val isKv: Boolean? = null,
    val mySubjects: List<SubjectAssignment>? = null,
    val submissionDeadline: String? = null,
    val isLockedByConference: Boolean? = null,
)

// MARK: - School-wide Behaviour Overview ("Alle Klassen")

@Serializable
data class BehaviorOverviewCounts(
    val green: Int,
    val yellow: Int,
    val red: Int,
    val timeout: Int,
    val cooldown: Int,
)

@Serializable
data class BehaviorOverviewStage(
    val level: Int,
    val title: String,
    val type: String,
    val behaviorGrade: String,
)

@Serializable
data class BehaviorOverviewIncident(
    val id: String,
    val kind: String,
    val sentAt: String,
    val taskAssignment: String,
) {
    val isCooldown: Boolean get() = kind == "cooldown"
}

@Serializable
data class BehaviorOverviewPupil(
    val id: Int,
    val fullName: String,
    val classId: Int,
    val className: String,
    val grade: Int,
    val rank: String? = null,
    val stage: BehaviorOverviewStage? = null,
    val counts: BehaviorOverviewCounts,
    val activeIncident: BehaviorOverviewIncident? = null,
    val canRecord: Boolean,
)

@Serializable
data class BehaviorOverview(
    val schoolWide: Boolean,
    val classes: List<StatClassOption>,
    val pupils: List<BehaviorOverviewPupil>,
)

// MARK: - Behavior Tags & Bulk Cards

@Serializable
data class BehaviorTag(
    val id: String,
    val targetType: String, // "green" | "yellow" | "red" | "timeout" | "cooldown"
    val label: String,
    val isActive: Boolean = true,
    val sortOrder: Int = 0,
    val createdAt: String? = null,
    val updatedAt: String? = null,
)

@Serializable
data class BehaviorTagsResponse(
    val tags: List<BehaviorTag> = emptyList(),
)

@Serializable
data class BulkCardTarget(
    val pupilId: Int,
    val classId: Int,
)

// MARK: - Class Cards & Timeouts (Schulalltag & Lernwerkstatt)

@Serializable
data class ClassCardItem(
    val id: String,
    @SerialName("pupil_id") val pupilId: Int,
    @SerialName("class_id") val classId: Int,
    @SerialName("teacher_id") val teacherId: Int? = null,
    @SerialName("teacher_short") val teacherShort: String? = null,
    @SerialName("teacher_name") val teacherName: String? = null,
    @SerialName("card_type") val cardType: String, // "green" | "yellow" | "red" | "cooldown"
    @SerialName("tag_id") val tagId: String? = null,
    @SerialName("tag_label") val tagLabel: String? = null,
    val note: String? = null,
    @SerialName("created_at") val createdAt: String,
)

@Serializable
data class TimeoutIncident(
    val id: String,
    @SerialName("pupil_id") val pupilId: Int,
    @SerialName("class_id") val classId: Int,
    @SerialName("sent_by_teacher_id") val sentByTeacherId: Int? = null,
    @SerialName("sent_at") val sentAt: String,
    @SerialName("recorded_at") val recordedAt: String? = null,
    val retroactive: Boolean? = null,
    @SerialName("task_assignment") val taskAssignment: String,
    @SerialName("tag_id") val tagId: String? = null,
    @SerialName("tag_label") val tagLabel: String? = null,
    val kind: String? = null, // "timeout" | "cooldown"
    val status: String, // "active" | "resolved" | "no_show"
    @SerialName("arrived_at") val arrivedAt: String? = null,
    @SerialName("checked_in_by") val checkedInBy: Int? = null,
    @SerialName("checked_in_by_short") val checkedInByShort: String? = null,
    @SerialName("pupil_name") val pupilName: String? = null,
    @SerialName("class_name") val className: String? = null,
    @SerialName("sent_by_short") val sentByShort: String? = null,
    @SerialName("sent_by_name") val sentByName: String? = null,
    @SerialName("resolved_at") val resolvedAt: String? = null,
    @SerialName("resolution_note") val resolutionNote: String? = null,
) {
    val isCooldown: Boolean get() = kind == "cooldown"
    val isArrived: Boolean get() = !arrivedAt.isNullOrBlank()
    val isNoShow: Boolean get() = status == "no_show"
}

@Serializable
data class TimeoutHistoryPage(
    val items: List<TimeoutIncident> = emptyList(),
    val total: Int = 0,
    val limit: Int = 50,
    val offset: Int = 0,
    val hasMore: Boolean = false,
)

// MARK: - School-Wide Bulk Card Results

@Serializable
data class BulkCreatedCard(
    val id: String,
    val pupilId: Int,
    val classId: Int,
    val cardType: String,
    val tagId: String? = null,
    val tagLabel: String? = null,
    val note: String? = null,
)

@Serializable
data class BulkCardsResponse(
    val cards: List<BulkCreatedCard> = emptyList(),
    val alertTriggered: Boolean = false,
    val alertPupilIds: List<Int> = emptyList(),
)

// MARK: - Schulstatistik

@Serializable
data class CardsSummaryTotals(
    val green: Int,
    val yellow: Int,
    val red: Int,
    val cooldown: Int,
    val timeout: Int,
    val total: Int,
)

@Serializable
data class IncidentByDayOfWeek(
    val day: Int,
    val dayName: String,
    val count: Int,
)

@Serializable
data class IncidentByPeriod(
    val period: Int,
    val label: String,
    val time: String,
    val count: Int,
)

@Serializable
data class CardsSummary(
    val totals: CardsSummaryTotals,
    val incidentsByDayOfWeek: List<IncidentByDayOfWeek>,
    val incidentsByPeriod: List<IncidentByPeriod>,
)

@Serializable
data class ClassBreakdownItem(
    val classId: Int,
    val className: String,
    val grade: Int,
    val pupilCount: Int,
    val green: Int,
    val yellow: Int,
    val red: Int,
    val cooldown: Int,
    val timeout: Int,
    val totalCards: Int,
    val totalIncidents: Int,
)

@Serializable
data class PupilCardStat(
    val id: Int,
    val fullName: String,
    val classId: Int,
    val className: String,
    val grade: Int,
    val green: Int,
    val yellow: Int,
    val red: Int,
    val timeout: Int,
    val cooldown: Int,
    val total: Int,
)

@Serializable
data class StatClassOption(
    val id: Int,
    val name: String,
    val grade: Int,
)

@Serializable
data class StatisticsResponse(
    val classes: List<StatClassOption>,
    val cardsSummary: CardsSummary? = null,
    val classBreakdown: List<ClassBreakdownItem>? = null,
    val pupilCardStats: List<PupilCardStat>? = null,
)

// MARK: - Pupil Behavior Profile

@Serializable
data class BehaviorStageInfo(
    val level: Int,
    val title: String,
    val type: String,
    val description: String,
    val thresholdLabel: String,
    val defaultGrade: String,
)

@Serializable
data class BehaviorStageStats(
    val greenCount: Int,
    val yellowCount: Int,
    val redCount: Int,
    val timeoutCount: Int,
)

@Serializable
data class PupilStageCalculation(
    val currentStage: Int,
    val positiveStage: Int,
    val consequenceStage: Int,
    val stageInfo: BehaviorStageInfo,
    val behaviorGrade: String,
    val stats: BehaviorStageStats,
)

@Serializable
data class PupilBehaviorActionItem(
    val id: String,
    @SerialName("stage_level") val stageLevel: Int,
    @SerialName("stage_title") val stageTitle: String,
    val status: String,
    @SerialName("action_date") val actionDate: String? = null,
    val notes: String? = null,
    @SerialName("teacher_short") val teacherShort: String? = null,
    @SerialName("teacher_name") val teacherName: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
)

@Serializable
data class PupilBehaviorProfileSummary(
    val id: Int,
    val fullName: String,
    val classId: Int,
    val className: String,
    val currentRank: String,
)

@Serializable
data class PupilBehaviorProfile(
    val pupil: PupilBehaviorProfileSummary,
    val calculation: PupilStageCalculation,
    val actions: List<PupilBehaviorActionItem>? = null,
)

// MARK: - WebUntis Absences

@Serializable
data class WebUntisAbsenceItem(
    val id: Int,
    val studentId: Int,
    val studentName: String? = null,
    val classId: Int? = null,
    val className: String? = null,
    val startTime: String? = null,
    val endTime: String? = null,
    val startDate: String? = null,
    val endDate: String? = null,
    val reason: String? = null,
    val excused: Boolean = false,
    val text: String? = null,
)

@Serializable
data class WebUntisAbsencesResponse(
    val absences: List<WebUntisAbsenceItem> = emptyList(),
)

enum class ClassAbsencesStatus {
    Idle,
    Loading,
    Loaded,
    Disconnected,
    Unavailable,
}

data class ActivePupilAbsence(
    val studentId: Int,
    val absence: WebUntisAbsenceItem,
    val timeRangeLabel: String?,
    val excused: Boolean,
    val reason: String?,
) {
    val pillDetails: String
        get() = listOfNotNull(
            timeRangeLabel,
            if (excused) "Entschuldigt" else "Unentschuldigt",
        ).joinToString(" · ")

    val pillLabel: String
        get() = if (pillDetails.isNotEmpty()) "Abwesend · $pillDetails" else "Abwesend"
}

// MARK: - Timeout Escalations (Schulleitung)

@Serializable
enum class EscalationStatus(val wireValue: String) {
    @SerialName("open") Open("open"),
    @SerialName("contact_pending") ContactPending("contact_pending"),
    @SerialName("scheduled") Scheduled("scheduled"),
    @SerialName("completed") Completed("completed");

    companion object {
        fun fromWireValue(raw: String?): EscalationStatus =
            entries.firstOrNull { it.wireValue == raw } ?: Open
    }
}

@Serializable
enum class EscalationContactChannel(val wireValue: String, val label: String) {
    @SerialName("phone") Phone("phone", "Telefon"),
    @SerialName("email") Email("email", "E-Mail"),
    @SerialName("in_person") InPerson("in_person", "Persönlich"),
    @SerialName("other") Other("other", "Sonstiges");

    companion object {
        fun fromWireValue(raw: String?): EscalationContactChannel? =
            entries.firstOrNull { it.wireValue == raw }
    }
}

@Serializable
data class EscalationTimeoutHistoryRow(
    val id: String,
    val pupilId: Int? = null,
    val sentAt: String = "",
    val taskAssignment: String = "",
    val status: String = "",
    val resolvedAt: String? = null,
    val sentByShort: String? = null,
)

@Serializable
data class TimeoutEscalationItem(
    val id: String? = null,
    val pupilId: Int,
    val pupilName: String,
    val classId: Int? = null,
    val className: String,
    val milestoneCount: Int,
    val totalTimeouts: Int,
    val status: String = "open",
    val handledAt: String? = null,
    val handledByShort: String? = null,
    val handledByName: String? = null,
    val notes: String? = null,
    val parentContactedAt: String? = null,
    val contactChannel: String? = null,
    val contactAttempts: Int = 0,
    val scheduledFor: String? = null,
    val completedAt: String? = null,
    val reopenedAt: String? = null,
    val reopenedBy: Int? = null,
    val reopenedByShort: String? = null,
    val reopenReason: String? = null,
    val updatedAt: String? = null,
    val timeoutsHistory: List<EscalationTimeoutHistoryRow> = emptyList(),
) {
    /** Stable key matching web `pupilId-milestoneCount` (id is null before first save). */
    val stableKey: String get() = "$pupilId-$milestoneCount"

    val resolvedStatus: EscalationStatus get() = EscalationStatus.fromWireValue(status)
    val resolvedContactChannel: EscalationContactChannel?
        get() = EscalationContactChannel.fromWireValue(contactChannel)
}

@Serializable
data class TimeoutEscalationsResponse(
    val pendingEscalations: List<TimeoutEscalationItem> = emptyList(),
    val handledEscalations: List<TimeoutEscalationItem> = emptyList(),
    val totalPendingCount: Int = pendingEscalations.size,
)

data class UpdateTimeoutEscalationRequest(
    val pupilId: Int,
    val milestoneCount: Int,
    val status: EscalationStatus? = null,
    val contactChannel: EscalationContactChannel? = null,
    val includeContactChannel: Boolean = false,
    val parentContactedAt: String? = null,
    val includeParentContactedAt: Boolean = false,
    val logContactAttempt: Boolean? = null,
    val contactAttempts: Int? = null,
    val scheduledFor: String? = null,
    val includeScheduledFor: Boolean = false,
    val notes: String? = null,
    val includeNotes: Boolean = false,
    val reopenReason: String? = null,
    val includeReopenReason: Boolean = false,
)

data class AcknowledgeTimeoutEscalationRequest(
    val pupilId: Int,
    val milestoneCount: Int,
    val notes: String? = null,
    val contactChannel: EscalationContactChannel? = null,
    val scheduledFor: String? = null,
    val parentContactedAt: String? = null,
)

@Serializable
data class EscalationMutationResponse(
    val success: Boolean = true,
)

object EscalationLimits {
    const val MAX_NOTES_LENGTH = 2000
    const val MAX_REOPEN_REASON_LENGTH = 1000
}

// MARK: - Account Settings (WebUntis, Outbox, Notifications, Recovery Email)

@Serializable
data class RecoveryEmailResponse(
    val success: Boolean = true,
    val user: User? = null,
)

@Serializable
data class SimpleSuccessResponse(
    val success: Boolean = true,
)

@Serializable
data class WebUntisStatusResponse(
    val connected: Boolean = false,
    val environment: String? = null,
    val server: String? = null,
    val school: String? = null,
    val account: String? = null, // "personal" | "service" | "none"
    val teacherShort: String? = null,
    val error: String? = null,
)

@Serializable
data class WebUntisLinkedAccount(
    val username: String,
    val teacherShort: String? = null,
    val school: String? = null,
    val server: String? = null,
    val authMethod: String? = null,
    val lastVerifiedAt: String? = null,
)

@Serializable
data class WebUntisAccountResponse(
    val connected: Boolean = false,
    val account: WebUntisLinkedAccount? = null,
)

@Serializable
data class WebUntisConnectResponse(
    val success: Boolean = true,
    val teacherShort: String? = null,
    val teacherName: String? = null,
    val personId: Int? = null,
)

@Serializable
data class WebUntisAutoSyncResponse(
    val success: Boolean = true,
    val webuntisAutoSyncCards: Boolean = false,
)

@Serializable
data class WebUntisOutboxItem(
    val id: String,
    val kind: String = "",
    val status: String = "pending", // "pending" | "processing" | "failed"
    val attempts: Int = 0,
    val maxAttempts: Int = 5,
    val lastError: String? = null,
    val nextAttemptAt: String? = null,
    val createdAt: String? = null,
    val date: String? = null,
    val time: String? = null,
    val eventKind: String? = null,
    val text: String? = null,
    val pupilName: String? = null,
    val className: String? = null,
    val canRetry: Boolean = false,
    val deliveryMode: String? = null, // "personal" | "service"
)

@Serializable
data class WebUntisOutboxResponse(
    val items: List<WebUntisOutboxItem> = emptyList(),
    val pendingCount: Int = 0,
    val failedCount: Int = 0,
    val canRetryAny: Boolean = false,
    val serviceAccountAvailable: Boolean = false,
)

@Serializable
data class WebUntisOutboxRetryAllResponse(
    val success: Boolean = true,
    val queued: Boolean = false,
    val requeued: Int = 0,
)

@Serializable
data class WebUntisOutboxRetryOneResult(
    val processed: Int = 0,
    val succeeded: Int = 0,
    val failed: Int = 0,
)

@Serializable
data class WebUntisOutboxRetryOneResponse(
    val success: Boolean = true,
    val requeued: Int = 0,
    val result: WebUntisOutboxRetryOneResult? = null,
)

@Serializable
data class WebUntisOutboxDeleteResponse(
    val success: Boolean = true,
    val deleted: Int = 0,
)

@Serializable
data class NotificationClassSubscription(
    val classId: Int,
    val className: String,
    val green: Boolean = false,
    val yellow: Boolean = false,
    val red: Boolean = false,
    val timeout: Boolean = false,
    val cooldown: Boolean = false,
    val weeklyDigest: Boolean = false,
) {
    val hasAnyFlag: Boolean
        get() = green || yellow || red || timeout || cooldown || weeklyDigest
}

@Serializable
data class NotificationPreferencesResponse(
    val email: String = "",
    val classes: List<NotificationClassSubscription> = emptyList(),
)

