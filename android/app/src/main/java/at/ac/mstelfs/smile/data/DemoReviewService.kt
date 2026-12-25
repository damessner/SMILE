package at.ac.mstelfs.smile.data

import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * Interactive in-memory backend used exclusively when an app reviewer signs in
 * with the dedicated demo credentials. Normal teacher accounts always
 * authenticate against the school server. Direct port of the iOS
 * `DemoReviewService`.
 */
class DemoReviewService internal constructor(
    private val behaviorTags: List<BehaviorTag>,
) {

    constructor() : this(defaultBehaviorTags)

    companion object {
        const val DEMO_USERNAME = "apple-review"
        const val DEMO_PASSWORD = "SmileReview2026!"

        fun matchesCredentials(username: String, password: String): Boolean =
            username.trim().lowercase() == DEMO_USERNAME && password == DEMO_PASSWORD

        private val defaultBehaviorTags = listOf(
            BehaviorTag(id = "demo-tag-g1", targetType = "green", label = "Vorbildliche Mitarbeit", isActive = true, sortOrder = 1),
            BehaviorTag(id = "demo-tag-g2", targetType = "green", label = "Hilfsbereitschaft", isActive = true, sortOrder = 2),
            BehaviorTag(id = "demo-tag-g3", targetType = "green", label = "Tolle Gruppenarbeit", isActive = true, sortOrder = 3),
            BehaviorTag(id = "demo-tag-g4", targetType = "green", label = "Verantwortungsbewusst", isActive = true, sortOrder = 4),
            BehaviorTag(id = "demo-tag-y1", targetType = "yellow", label = "Unterrichtsstörung", isActive = true, sortOrder = 1),
            BehaviorTag(id = "demo-tag-y2", targetType = "yellow", label = "Arbeitsmaterial vergessen", isActive = true, sortOrder = 2),
            BehaviorTag(id = "demo-tag-y3", targetType = "yellow", label = "Regelverstoß", isActive = true, sortOrder = 3),
            BehaviorTag(id = "demo-tag-y4", targetType = "yellow", label = "Handy im Unterricht", isActive = true, sortOrder = 4),
            BehaviorTag(id = "demo-tag-r1", targetType = "red", label = "Schwere Unterrichtsstörung", isActive = true, sortOrder = 1),
            BehaviorTag(id = "demo-tag-r2", targetType = "red", label = "Respektloses Verhalten", isActive = true, sortOrder = 2),
            BehaviorTag(id = "demo-tag-r3", targetType = "red", label = "Gefährdung anderer", isActive = true, sortOrder = 3),
            BehaviorTag(id = "demo-tag-t1", targetType = "timeout", label = "Wiederholte Störung", isActive = true, sortOrder = 1),
            BehaviorTag(id = "demo-tag-t2", targetType = "timeout", label = "Arbeitsverweigerung", isActive = true, sortOrder = 2),
            BehaviorTag(id = "demo-tag-t3", targetType = "timeout", label = "Konflikt in der Klasse", isActive = true, sortOrder = 3),
            BehaviorTag(id = "demo-tag-c1", targetType = "cooldown", label = "Kurze Auszeit benötigt", isActive = true, sortOrder = 1),
            BehaviorTag(id = "demo-tag-c2", targetType = "cooldown", label = "Überforderung / Unruhe", isActive = true, sortOrder = 2),
        )
    }

    val demoUser = User(
        id = "demo-review-user",
        username = DEMO_USERNAME,
        role = "teacher",
        teacherId = 1,
        teacher = TeacherInfo(id = 1, shortName = "MES", fullName = "Demo Lehrperson"),
        mustChangePassword = false,
        viewAs = false,
        actUsername = null,
        schoolWideBehaviour = true,
    )

    private data class DemoPupilSeed(val id: Int, val classId: Int, val fullName: String, val baseRank: String)

    private val classes = listOf(
        SchoolClass(
            id = 1, name = "3a", grade = 7, headTeacher1 = "MES", headTeacher2 = "HUB",
            canAccessRaster = true, canRate = true, isKv = true,
            mySubjects = listOf(
                SubjectAssignment(code = "D", name = "Deutsch", isCoreSmile = true, hours = 4),
                SubjectAssignment(code = "M", name = "Mathematik", isCoreSmile = true, hours = 4),
            ),
        ),
        SchoolClass(
            id = 2, name = "3b", grade = 7, headTeacher1 = "SCH", headTeacher2 = "MAY",
            canAccessRaster = true, canRate = true, isKv = false,
            mySubjects = listOf(SubjectAssignment(code = "D", name = "Deutsch", isCoreSmile = true, hours = 4)),
        ),
    )

    private val pupilSeeds = listOf(
        DemoPupilSeed(id = 101, classId = 1, fullName = "Muster Anna", baseRank = "Meister"),
        DemoPupilSeed(id = 102, classId = 1, fullName = "Beispiel Lukas", baseRank = "Geselle"),
        DemoPupilSeed(id = 103, classId = 1, fullName = "Demo Sophie", baseRank = "Meister"),
        DemoPupilSeed(id = 104, classId = 1, fullName = "Probe Noah", baseRank = "Lehrling"),
        DemoPupilSeed(id = 201, classId = 2, fullName = "Vorlage Mia", baseRank = "Meister"),
        DemoPupilSeed(id = 202, classId = 2, fullName = "Test Jonas", baseRank = "Geselle"),
    )

    private val cards = mutableListOf<ClassCardItem>()
    private val timeouts = mutableListOf<TimeoutIncident>()
    private val evaluations = mutableListOf<Evaluation>()
    private val escalations = mutableListOf<TimeoutEscalationItem>()
    private var nextIdCounter = 100

    init {
        reset()
    }

    fun reset() {
        val now = isoString(Instant.now())
        val earlier = isoString(Instant.now().minus(1, ChronoUnit.HOURS))
        val yesterday = isoString(Instant.now().minus(1, ChronoUnit.DAYS))
        val twoDaysAgo = isoString(Instant.now().minus(2, ChronoUnit.DAYS))
        val fourDaysAgo = isoString(Instant.now().minus(4, ChronoUnit.DAYS))
        val tomorrowAfternoon = isoString(Instant.now().plus(1, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS))

        cards.clear()
        cards.addAll(
            listOf(
                ClassCardItem("demo-c-1", 101, 1, 1, "MES", "Demo Lehrperson", "green", "demo-tag-g2", "Hilfsbereitschaft", "Sehr hilfsbereit in der Gruppenarbeit", yesterday),
                ClassCardItem("demo-c-2", 101, 1, 1, "MES", "Demo Lehrperson", "green", "demo-tag-g1", "Vorbildliche Mitarbeit", "Vorbildliche Mitarbeit im Unterricht", earlier),
                ClassCardItem("demo-c-3", 102, 1, 1, "MES", "Demo Lehrperson", "yellow", "demo-tag-y2", "Arbeitsmaterial vergessen", "Mathebuch vergessen", yesterday),
                ClassCardItem("demo-c-4", 201, 2, 1, "MES", "Demo Lehrperson", "green", null, null, "Referat sauber vorbereitet", now),
            )
        )

        timeouts.clear()
        timeouts.addAll(
            listOf(
                TimeoutIncident(
                    id = "demo-to-1", pupilId = 104, classId = 1, sentByTeacherId = 1,
                    sentAt = earlier, recordedAt = null, retroactive = false,
                    taskAssignment = "Arbeitsauftrag S. 42 Nr. 1–4 selbstständig fertigstellen",
                    tagId = "demo-tag-t1", tagLabel = "Wiederholte Störung",
                    kind = "timeout", status = "active",
                    pupilName = "Probe Noah", className = "3a", sentByShort = "MES", sentByName = "Demo Lehrperson",
                    resolvedAt = null, resolutionNote = null,
                ),
                TimeoutIncident(
                    id = "demo-to-2", pupilId = 202, classId = 2, sentByTeacherId = 1,
                    sentAt = yesterday, recordedAt = null, retroactive = false,
                    taskAssignment = "Reflexionsbogen ausgefüllt",
                    tagId = "demo-tag-t2", tagLabel = "Arbeitsverweigerung",
                    kind = "timeout", status = "resolved",
                    pupilName = "Test Jonas", className = "3b", sentByShort = "MES", sentByName = "Demo Lehrperson",
                    resolvedAt = earlier, resolutionNote = "Aufgabe vollständig erledigt",
                ),
            )
        )

        evaluations.clear()
        evaluations.addAll(
            listOf(
                Evaluation("demo-e-101-d", "demo-r1", 101, 1, "D", 1, "Meister", null, null, true, emptyList()),
                Evaluation("demo-e-101-m", "demo-r1", 101, 1, "M", 1, "Meister", null, null, true, emptyList()),
                Evaluation("demo-e-102-d", "demo-r1", 102, 1, "D", 1, "Geselle", null, null, false, emptyList()),
                Evaluation("demo-e-103-d", "demo-r1", 103, 1, "D", 1, "Meister", null, null, false, emptyList()),
                Evaluation("demo-e-201-d", "demo-r1", 201, 2, "D", 1, "Meister", null, null, true, emptyList()),
            )
        )

        escalations.clear()
        escalations.addAll(
            listOf(
                TimeoutEscalationItem(
                    id = null,
                    pupilId = 104,
                    pupilName = "Probe Noah",
                    classId = 1,
                    className = "3a",
                    milestoneCount = 3,
                    totalTimeouts = 3,
                    status = EscalationStatus.Open.wireValue,
                    contactAttempts = 0,
                    timeoutsHistory = listOf(
                        EscalationTimeoutHistoryRow(
                            id = "demo-to-1",
                            pupilId = 104,
                            sentAt = earlier,
                            taskAssignment = "Arbeitsauftrag S. 42 Nr. 1–4 selbstständig fertigstellen",
                            status = "active",
                            sentByShort = "MES",
                        ),
                        EscalationTimeoutHistoryRow(
                            id = "demo-to-1b",
                            pupilId = 104,
                            sentAt = twoDaysAgo,
                            taskAssignment = "Reflexionsbogen ausfüllen",
                            status = "resolved",
                            resolvedAt = yesterday,
                            sentByShort = "HUB",
                        ),
                        EscalationTimeoutHistoryRow(
                            id = "demo-to-1c",
                            pupilId = 104,
                            sentAt = fourDaysAgo,
                            taskAssignment = "Übungsblatt Bruchrechnen abschließen",
                            status = "resolved",
                            resolvedAt = fourDaysAgo,
                            sentByShort = "MES",
                        ),
                    ),
                ),
                TimeoutEscalationItem(
                    id = "demo-esc-202-3",
                    pupilId = 202,
                    pupilName = "Test Jonas",
                    classId = 2,
                    className = "3b",
                    milestoneCount = 3,
                    totalTimeouts = 4,
                    status = EscalationStatus.Scheduled.wireValue,
                    handledAt = yesterday,
                    handledByShort = "MED",
                    handledByName = "Schulleitung Demo",
                    notes = "Mutter telefonisch informiert, Nachholtermin vereinbart",
                    parentContactedAt = yesterday,
                    contactChannel = EscalationContactChannel.Phone.wireValue,
                    contactAttempts = 1,
                    scheduledFor = tomorrowAfternoon,
                    updatedAt = yesterday,
                    timeoutsHistory = listOf(
                        EscalationTimeoutHistoryRow(
                            id = "demo-to-2",
                            pupilId = 202,
                            sentAt = yesterday,
                            taskAssignment = "Reflexionsbogen ausgefüllt",
                            status = "resolved",
                            resolvedAt = earlier,
                            sentByShort = "MES",
                        ),
                        EscalationTimeoutHistoryRow(
                            id = "demo-to-2b",
                            pupilId = 202,
                            sentAt = twoDaysAgo,
                            taskAssignment = "Textverständnis S. 18 bearbeiten",
                            status = "resolved",
                            resolvedAt = twoDaysAgo,
                            sentByShort = "SCH",
                        ),
                        EscalationTimeoutHistoryRow(
                            id = "demo-to-2c",
                            pupilId = 202,
                            sentAt = fourDaysAgo,
                            taskAssignment = "Vokabelübung Unit 3",
                            status = "resolved",
                            resolvedAt = fourDaysAgo,
                            sentByShort = "MAY",
                        ),
                    ),
                ),
                TimeoutEscalationItem(
                    id = "demo-esc-102-3",
                    pupilId = 102,
                    pupilName = "Beispiel Lukas",
                    classId = 1,
                    className = "3a",
                    milestoneCount = 3,
                    totalTimeouts = 3,
                    status = EscalationStatus.Completed.wireValue,
                    handledAt = yesterday,
                    handledByShort = "MED",
                    handledByName = "Schulleitung Demo",
                    notes = "Elterngespräch und Nachholtermin erfolgreich absolviert",
                    parentContactedAt = twoDaysAgo,
                    contactChannel = EscalationContactChannel.InPerson.wireValue,
                    contactAttempts = 2,
                    scheduledFor = yesterday,
                    completedAt = yesterday,
                    updatedAt = yesterday,
                    timeoutsHistory = listOf(
                        EscalationTimeoutHistoryRow(
                            id = "demo-to-3a",
                            pupilId = 102,
                            sentAt = twoDaysAgo,
                            taskAssignment = "Mathe-Aufgaben nacharbeiten",
                            status = "resolved",
                            resolvedAt = twoDaysAgo,
                            sentByShort = "MES",
                        ),
                        EscalationTimeoutHistoryRow(
                            id = "demo-to-3b",
                            pupilId = 102,
                            sentAt = fourDaysAgo,
                            taskAssignment = "Deutsch-Arbeitsblatt fertigstellen",
                            status = "resolved",
                            resolvedAt = fourDaysAgo,
                            sentByShort = "HUB",
                        ),
                    ),
                ),
            )
        )

        nextIdCounter = 100
    }

    // MARK: - Queries

    fun getCurrentTimetable(): TimetableResponse {
        val current = TimetableLesson(
            id = 1, classId = 1, className = "3a", teacherId = 1, teacherShort = "MES",
            subjectCode = "D", subjectName = "Deutsch", room = "R204", dayOfWeek = 2, period = 3,
        )
        return TimetableResponse(
            isTeacher = true, dayOfWeek = 2, period = 3,
            periodInfo = PeriodInfo(period = 3, start = "09:50", end = "10:40", label = "3. Stunde"),
            isSchoolHours = true, currentLesson = current, nextLesson = null,
            todayLessons = listOf(current), weekLessonsCount = 22,
        )
    }

    fun getClasses(): List<SchoolClass> = classes

    fun getClassPupils(classId: Int): ClassPupilsResponse {
        val schoolClass = classes.firstOrNull { it.id == classId } ?: classes[0]
        val list = pupilSeeds.filter { it.classId == classId }.map { buildPupilWithData(it) }
        return ClassPupilsResponse(
            pupils = list,
            canAccessRaster = schoolClass.canAccessRaster,
            canRate = schoolClass.canRate,
            isKv = schoolClass.isKv,
            mySubjects = schoolClass.mySubjects,
            submissionDeadline = "2026-12-18T12:00:00.000Z",
            isLockedByConference = false,
        )
    }

    fun getClassCards(classId: Int): List<ClassCardItem> = cards.filter { it.classId == classId }

    fun getClassTimeouts(classId: Int): List<TimeoutIncident> = timeouts.filter { it.classId == classId }

    fun getActiveTimeouts(): List<TimeoutIncident> = timeouts.filter { it.status == "active" }

    fun getTimeoutHistory(): List<TimeoutIncident> = timeouts.filter { it.status == "resolved" }

    fun getTimeoutHistoryPage(
        q: String? = null,
        from: String? = null,
        to: String? = null,
        limit: Int = 50,
        offset: Int = 0,
    ): TimeoutHistoryPage {
        val needle = q?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
        val filtered = timeouts.filter { item ->
            item.status != "active" &&
                (needle == null || (item.pupilName?.lowercase()?.contains(needle) == true)) &&
                isWithinDateRange(item.sentAt, from, to)
        }
        val safeOffset = offset.coerceAtLeast(0)
        val safeLimit = limit.coerceIn(1, 200)
        val pageItems = filtered.drop(safeOffset).take(safeLimit)
        return TimeoutHistoryPage(
            items = pageItems,
            total = filtered.size,
            limit = safeLimit,
            offset = safeOffset,
            hasMore = safeOffset + pageItems.size < filtered.size,
        )
    }

    fun getTimeoutEscalations(): TimeoutEscalationsResponse {
        val pending = escalations.filter { it.resolvedStatus != EscalationStatus.Completed }
        val handled = escalations.filter { it.resolvedStatus == EscalationStatus.Completed }
        return TimeoutEscalationsResponse(
            pendingEscalations = pending,
            handledEscalations = handled,
            totalPendingCount = pending.size,
        )
    }

    fun updateTimeoutEscalation(request: UpdateTimeoutEscalationRequest): EscalationMutationResponse {
        val idx = escalations.indexOfFirst {
            it.pupilId == request.pupilId && it.milestoneCount == request.milestoneCount
        }
        if (idx < 0) {
            throw ApiException.ServerError(404, "Eskalation nicht gefunden.", null)
        }
        val existing = escalations[idx]
        val now = isoString(Instant.now())
        val prevStatus = existing.resolvedStatus

        val nextChannel = if (request.includeContactChannel) {
            request.contactChannel?.wireValue
        } else {
            existing.contactChannel
        }
        val nextScheduledFor = if (request.includeScheduledFor) {
            request.scheduledFor?.trim()?.takeIf { it.isNotEmpty() }
        } else {
            existing.scheduledFor
        }

        var nextAttempts = existing.contactAttempts
        if (request.contactAttempts != null) {
            nextAttempts = request.contactAttempts.coerceIn(0, 100)
        } else if (request.logContactAttempt == true) {
            nextAttempts += 1
        } else if (request.includeContactChannel && nextChannel != null && nextAttempts == 0) {
            nextAttempts = 1
        }

        val nextParentContactedAt = when {
            request.includeParentContactedAt -> request.parentContactedAt?.trim()?.takeIf { it.isNotEmpty() }
            request.logContactAttempt == true || (request.includeContactChannel && nextChannel != null && existing.parentContactedAt == null) -> now
            else -> existing.parentContactedAt
        }

        val nextNotes = if (request.includeNotes) {
            request.notes?.trim()?.take(EscalationLimits.MAX_NOTES_LENGTH)?.takeIf { it.isNotEmpty() }
        } else {
            existing.notes
        }

        val nextStatus = when {
            request.status != null -> request.status
            prevStatus == EscalationStatus.Completed -> EscalationStatus.Completed
            nextScheduledFor != null -> EscalationStatus.Scheduled
            nextChannel != null || nextParentContactedAt != null || nextAttempts > 0 || nextNotes != null -> EscalationStatus.ContactPending
            else -> EscalationStatus.Open
        }

        val reopening = prevStatus == EscalationStatus.Completed && nextStatus != EscalationStatus.Completed
        val nextCompletedAt = if (nextStatus == EscalationStatus.Completed) existing.completedAt ?: now else null
        val nextReopenedAt = if (reopening) now else existing.reopenedAt
        val nextReopenedByShort = if (reopening) demoUser.shortBadge else existing.reopenedByShort
        val nextReopenReason = if (reopening) {
            request.reopenReason?.trim()?.take(EscalationLimits.MAX_REOPEN_REASON_LENGTH)?.takeIf { it.isNotEmpty() }
        } else if (request.includeReopenReason) {
            request.reopenReason?.trim()?.take(EscalationLimits.MAX_REOPEN_REASON_LENGTH)?.takeIf { it.isNotEmpty() }
        } else {
            existing.reopenReason
        }

        escalations[idx] = existing.copy(
            id = existing.id ?: "demo-esc-${existing.pupilId}-${existing.milestoneCount}",
            status = nextStatus.wireValue,
            handledAt = now,
            handledByShort = demoUser.shortBadge,
            handledByName = demoUser.displayName,
            notes = nextNotes,
            parentContactedAt = nextParentContactedAt,
            contactChannel = nextChannel,
            contactAttempts = nextAttempts,
            scheduledFor = nextScheduledFor,
            completedAt = nextCompletedAt,
            reopenedAt = nextReopenedAt,
            reopenedByShort = nextReopenedByShort,
            reopenReason = nextReopenReason,
            updatedAt = now,
        )
        return EscalationMutationResponse(success = true)
    }

    fun acknowledgeTimeoutEscalation(request: AcknowledgeTimeoutEscalationRequest): EscalationMutationResponse {
        val notes = request.notes?.trim()?.take(EscalationLimits.MAX_NOTES_LENGTH)?.takeIf { it.isNotEmpty() }
            ?: "Eltern verständigt & Nachholtermin am Nachmittag vereinbart"
        return updateTimeoutEscalation(
            UpdateTimeoutEscalationRequest(
                pupilId = request.pupilId,
                milestoneCount = request.milestoneCount,
                status = EscalationStatus.Completed,
                contactChannel = request.contactChannel,
                includeContactChannel = request.contactChannel != null,
                parentContactedAt = request.parentContactedAt ?: isoString(Instant.now()),
                includeParentContactedAt = true,
                scheduledFor = request.scheduledFor,
                includeScheduledFor = request.scheduledFor != null,
                notes = notes,
                includeNotes = true,
            )
        )
    }

    fun getBehaviorTags(targetType: String? = null): List<BehaviorTag> {
        if (targetType.isNullOrBlank()) return behaviorTags.filter { it.isActive }
        return behaviorTags.filter { it.isActive && it.targetType == targetType }
    }

    fun getStatistics(classId: String, startDate: String? = null, endDate: String? = null): StatisticsResponse {
        val filterClassId = classId.toIntOrNull()
        val dateFilteredCards = cards.filter { isWithinDateRange(it.createdAt, startDate, endDate) }
        val dateFilteredTimeouts = timeouts.filter { isWithinDateRange(it.sentAt, startDate, endDate) }
        val scopedCards = if (filterClassId == null) dateFilteredCards else dateFilteredCards.filter { it.classId == filterClassId }
        val scopedTimeouts = if (filterClassId == null) dateFilteredTimeouts else dateFilteredTimeouts.filter { it.classId == filterClassId }

        val green = scopedCards.count { it.cardType == "green" }
        val yellow = scopedCards.count { it.cardType == "yellow" }
        val red = scopedCards.count { it.cardType == "red" }
        val cooldown = scopedCards.count { it.cardType == "cooldown" } + scopedTimeouts.count { it.kind == "cooldown" }
        val timeout = scopedTimeouts.count { it.kind != "cooldown" }

        val summary = CardsSummary(
            totals = CardsSummaryTotals(
                green = green, yellow = yellow, red = red, cooldown = cooldown, timeout = timeout,
                total = green + yellow + red + cooldown + timeout,
            ),
            incidentsByDayOfWeek = listOf(
                IncidentByDayOfWeek(1, "Mo", maxOf(1, yellow)),
                IncidentByDayOfWeek(2, "Di", maxOf(1, timeout)),
                IncidentByDayOfWeek(3, "Mi", maxOf(1, green / 2)),
                IncidentByDayOfWeek(4, "Do", 1),
                IncidentByDayOfWeek(5, "Fr", 1),
            ),
            incidentsByPeriod = listOf(
                IncidentByPeriod(1, "1. Std", "07:50", 1),
                IncidentByPeriod(2, "2. Std", "08:45", 2),
                IncidentByPeriod(3, "3. Std", "09:50", maxOf(1, timeout)),
            ),
        )

        val breakdown = classes.map { cls ->
            val cCards = dateFilteredCards.filter { it.classId == cls.id }
            val cTos = dateFilteredTimeouts.filter { it.classId == cls.id }
            val g = cCards.count { it.cardType == "green" }
            val y = cCards.count { it.cardType == "yellow" }
            val r = cCards.count { it.cardType == "red" }
            val cd = cCards.count { it.cardType == "cooldown" } + cTos.count { it.kind == "cooldown" }
            val to = cTos.count { it.kind != "cooldown" }
            ClassBreakdownItem(
                classId = cls.id, className = cls.name, grade = cls.grade ?: 7,
                pupilCount = pupilSeeds.count { it.classId == cls.id },
                green = g, yellow = y, red = r, cooldown = cd, timeout = to,
                totalCards = g + y + r, totalIncidents = to + cd,
            )
        }

        val pupilStats = pupilSeeds
            .filter { filterClassId == null || it.classId == filterClassId }
            .map { seed ->
                val pCards = dateFilteredCards.filter { it.pupilId == seed.id }
                val pTos = dateFilteredTimeouts.filter { it.pupilId == seed.id }
                val cls = classes.firstOrNull { it.id == seed.classId }
                val g = pCards.count { it.cardType == "green" }
                val y = pCards.count { it.cardType == "yellow" }
                val r = pCards.count { it.cardType == "red" }
                val cd = pCards.count { it.cardType == "cooldown" } + pTos.count { it.kind == "cooldown" }
                val to = pTos.count { it.kind != "cooldown" }
                PupilCardStat(
                    id = seed.id, fullName = seed.fullName, classId = seed.classId,
                    className = cls?.name ?: "3a", grade = cls?.grade ?: 7,
                    green = g, yellow = y, red = r, timeout = to, cooldown = cd,
                    total = g + y + r + to + cd,
                )
            }

        val tagCounts = linkedMapOf<String, Int>()
        scopedCards.forEach { card ->
            val tid = card.tagId ?: return@forEach
            if (card.cardType != "cooldown") {
                tagCounts[tid] = (tagCounts[tid] ?: 0) + 1
            }
        }
        scopedTimeouts.forEach { incident ->
            val tid = incident.tagId ?: return@forEach
            tagCounts[tid] = (tagCounts[tid] ?: 0) + 1
        }
        val tagById = behaviorTags.associateBy { it.id }
        val tagBreakdown = tagCounts.entries
            .mapNotNull { (tid, count) ->
                val tag = tagById[tid] ?: return@mapNotNull null
                TagBreakdownItem(
                    tagId = tag.id,
                    label = tag.label,
                    targetType = tag.targetType,
                    isActive = tag.isActive,
                    count = count,
                )
            }
            .sortedWith(compareByDescending<TagBreakdownItem> { it.count }.thenBy { it.label })

        return StatisticsResponse(
            classes = classes.map { StatClassOption(it.id, it.name, it.grade ?: 7) },
            cardsSummary = summary,
            tagBreakdown = tagBreakdown,
            classBreakdown = breakdown,
            pupilCardStats = pupilStats,
        )
    }

    fun getStatisticsIncidents(
        classId: String = "all",
        startDate: String? = null,
        endDate: String? = null,
        cardType: String? = null,
        tagId: String? = null,
        weekday: Int? = null,
        period: Int? = null,
        q: String? = null,
        limit: Int = 50,
        offset: Int = 0,
    ): StatisticsIncidentsResponse {
        val filterClassId = if (classId == "all") null else classId.toIntOrNull()
        val classNameById = classes.associate { it.id to it.name }
        val pupilNameById = pupilSeeds.associate { it.id to it.fullName }

        val dateFilteredCards = cards.filter { isWithinDateRange(it.createdAt, startDate, endDate) }
        val dateFilteredTimeouts = timeouts.filter { isWithinDateRange(it.sentAt, startDate, endDate) }
        val syntheticDemoEntries = listOf(
            StatisticsIncidentItem(
                id = "demo-syn-red-1",
                source = "card",
                type = "red",
                pupilId = 104,
                pupilName = pupilNameById[104] ?: "Probe Noah",
                classId = 1,
                className = classNameById[1] ?: "3a",
                teacherShort = "MES",
                tagId = "demo-tag-r1",
                tagLabel = "Schwere Unterrichtsstörung",
                note = "Wiederholte Störung trotz Ermahnung",
                timestamp = isoString(Instant.now().minus(2, ChronoUnit.HOURS)),
                weekday = 1,
                period = 1,
            ),
            StatisticsIncidentItem(
                id = "demo-syn-yellow-4",
                source = "card",
                type = "yellow",
                pupilId = 102,
                pupilName = pupilNameById[102] ?: "Beispiel Lukas",
                classId = 1,
                className = classNameById[1] ?: "3a",
                teacherShort = "MES",
                tagId = "demo-tag-y1",
                tagLabel = "Unterrichtsstörung",
                note = "Unruhe während der Gruppenarbeit",
                timestamp = isoString(Instant.now().minus(3, ChronoUnit.HOURS)),
                weekday = 4,
                period = 2,
            ),
            StatisticsIncidentItem(
                id = "demo-syn-timeout-5",
                source = "timeout",
                type = "timeout",
                pupilId = 202,
                pupilName = pupilNameById[202] ?: "Test Jonas",
                classId = 2,
                className = classNameById[2] ?: "3b",
                teacherShort = "MES",
                tagId = "demo-tag-t3",
                tagLabel = "Konflikt in der Klasse",
                status = "resolved",
                note = "Kurze Klärung im Time-Out Raum",
                timestamp = isoString(Instant.now().minus(5, ChronoUnit.HOURS)),
                weekday = 5,
                period = 3,
            ),
            StatisticsIncidentItem(
                id = "demo-syn-cooldown-2",
                source = "timeout",
                type = "cooldown",
                pupilId = 103,
                pupilName = pupilNameById[103] ?: "Demo Sophie",
                classId = 1,
                className = classNameById[1] ?: "3a",
                teacherShort = "MES",
                tagId = "demo-tag-c1",
                tagLabel = "Kurze Auszeit benötigt",
                status = "resolved",
                note = "5 Minuten Cool-Down vereinbart",
                timestamp = isoString(Instant.now().minus(6, ChronoUnit.HOURS)),
                weekday = 2,
                period = 2,
            ),
        ).filter { entry ->
            (filterClassId == null || entry.classId == filterClassId) &&
                isWithinDateRange(entry.timestamp, startDate, endDate)
        }

        val combined = mutableListOf<StatisticsIncidentItem>()
        combined.addAll(syntheticDemoEntries)
        dateFilteredCards.forEachIndexed { idx, card ->
            if (filterClassId != null && card.classId != filterClassId) return@forEachIndexed
            val resolvedWeekday = ((idx % 5) + 1)
            val resolvedPeriod = ((idx % 3) + 1)
            combined.add(
                StatisticsIncidentItem(
                    id = card.id,
                    source = "card",
                    type = card.cardType,
                    pupilId = card.pupilId,
                    pupilName = pupilNameById[card.pupilId] ?: "Schüler #${card.pupilId}",
                    classId = card.classId,
                    className = classNameById[card.classId] ?: "3a",
                    teacherShort = card.teacherShort,
                    tagId = card.tagId,
                    tagLabel = card.tagLabel,
                    note = card.note,
                    timestamp = card.createdAt,
                    weekday = resolvedWeekday,
                    period = resolvedPeriod,
                ),
            )
        }
        dateFilteredTimeouts.forEachIndexed { idx, incident ->
            if (filterClassId != null && incident.classId != filterClassId) return@forEachIndexed
            val resolvedType = if (incident.kind == "cooldown") "cooldown" else "timeout"
            val resolvedWeekday = (((idx + 1) % 5) + 1)
            val resolvedPeriod = (((idx + 2) % 3) + 1)
            combined.add(
                StatisticsIncidentItem(
                    id = incident.id,
                    source = "timeout",
                    type = resolvedType,
                    pupilId = incident.pupilId,
                    pupilName = incident.pupilName ?: pupilNameById[incident.pupilId] ?: "Schüler #${incident.pupilId}",
                    classId = incident.classId,
                    className = incident.className ?: classNameById[incident.classId] ?: "3a",
                    teacherShort = incident.sentByShort,
                    tagId = incident.tagId,
                    tagLabel = incident.tagLabel,
                    status = incident.status,
                    note = incident.taskAssignment,
                    timestamp = incident.sentAt,
                    weekday = resolvedWeekday,
                    period = resolvedPeriod,
                ),
            )
        }

        val hasExplicitCardType = !cardType.isNullOrBlank()
        val allowedTypes: Set<String> = when {
            hasExplicitCardType -> cardType!!.split(",").map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
            (weekday != null || period != null) && tagId.isNullOrBlank() -> setOf("yellow", "red", "timeout")
            else -> setOf("green", "yellow", "red", "timeout", "cooldown")
        }
        val cleanTagId = tagId?.trim()?.takeIf { it.isNotEmpty() }
        val cleanQuery = q?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }

        val filtered = combined.filter { item ->
            if (item.type !in allowedTypes) return@filter false
            if (cleanTagId != null && item.tagId != cleanTagId) return@filter false
            if (weekday != null && item.weekday != weekday) return@filter false
            if (period != null && item.period != period) return@filter false
            if (cleanQuery != null) {
                val haystack = listOfNotNull(
                    item.pupilName,
                    item.className,
                    item.tagLabel,
                    item.note,
                    item.teacherShort,
                ).joinToString(" ").lowercase()
                if (cleanQuery !in haystack) return@filter false
            }
            true
        }.sortedByDescending { it.timestamp }

        val safeLimit = limit.coerceIn(1, 200)
        val safeOffset = offset.coerceAtLeast(0)
        val page = filtered.drop(safeOffset).take(safeLimit)
        return StatisticsIncidentsResponse(
            items = page,
            total = filtered.size,
            limit = safeLimit,
            offset = safeOffset,
            hasMore = safeOffset + page.size < filtered.size,
        )
    }

    fun getBehaviorOverview(): BehaviorOverview {
        val overviewPupils = pupilSeeds.map { seed ->
            val cls = classes.firstOrNull { it.id == seed.classId }
            val pCards = cards.filter { it.pupilId == seed.id }
            val pTos = timeouts.filter { it.pupilId == seed.id }
            val active = pTos.firstOrNull { it.status == "active" }
            val g = pCards.count { it.cardType == "green" }
            val y = pCards.count { it.cardType == "yellow" }
            val r = pCards.count { it.cardType == "red" }
            val cd = pCards.count { it.cardType == "cooldown" } + pTos.count { it.kind == "cooldown" }
            val to = pTos.count { it.kind != "cooldown" }
            val stage = computeStage(g, y, r, to)
            BehaviorOverviewPupil(
                id = seed.id, fullName = seed.fullName, classId = seed.classId,
                className = cls?.name ?: "3a", grade = cls?.grade ?: 7,
                rank = buildPupilWithData(seed).effectiveRank().value,
                stage = BehaviorOverviewStage(stage.currentStage, stage.stageInfo.title, stage.stageInfo.type, stage.behaviorGrade),
                counts = BehaviorOverviewCounts(g, y, r, to, cd),
                activeIncident = active?.let {
                    BehaviorOverviewIncident(it.id, it.kind ?: "timeout", it.sentAt, it.taskAssignment)
                },
                canRecord = true,
            )
        }
        return BehaviorOverview(
            schoolWide = true,
            classes = classes.map { StatClassOption(it.id, it.name, it.grade ?: 7) },
            pupils = overviewPupils,
        )
    }

    fun getPupilBehaviorProfile(pupilId: Int): PupilBehaviorProfile {
        val seed = pupilSeeds.firstOrNull { it.id == pupilId } ?: pupilSeeds[0]
        val cls = classes.firstOrNull { it.id == seed.classId }
        val pCards = cards.filter { it.pupilId == seed.id }
        val pTos = timeouts.filter { it.pupilId == seed.id }

        val g = pCards.count { it.cardType == "green" }
        val y = pCards.count { it.cardType == "yellow" }
        val r = pCards.count { it.cardType == "red" }
        val to = pTos.count { it.kind != "cooldown" }
        val calculation = computeStage(g, y, r, to)
        val effective = buildPupilWithData(seed).effectiveRank().value

        return PupilBehaviorProfile(
            pupil = PupilBehaviorProfileSummary(seed.id, seed.fullName, seed.classId, cls?.name ?: "3a", effective),
            calculation = calculation,
            actions = listOf(
                PupilBehaviorActionItem(
                    id = "demo-act-${seed.id}",
                    stageLevel = calculation.currentStage,
                    stageTitle = calculation.stageInfo.title,
                    status = "documented",
                    actionDate = "2026-11-15",
                    notes = "Beispiel-Maßnahme im Demo-Modus",
                    teacherShort = "MES",
                    teacherName = "Demo Lehrperson",
                    createdAt = isoString(Instant.now()),
                )
            ),
        )
    }

    // MARK: - Mutations

    fun issueCard(pupilId: Int, classId: Int, cardType: String, note: String?, tagId: String? = null) {
        nextIdCounter += 1
        val resolvedTag = tagId?.let { id -> behaviorTags.firstOrNull { it.id == id } }
        val cleanNote = note?.trim()?.takeIf { it.isNotEmpty() }
        cards.add(
            0,
            ClassCardItem(
                id = "demo-c-$nextIdCounter", pupilId = pupilId, classId = classId,
                teacherId = 1, teacherShort = "MES", teacherName = "Demo Lehrperson",
                cardType = cardType, tagId = resolvedTag?.id, tagLabel = resolvedTag?.label,
                note = cleanNote, createdAt = isoString(Instant.now()),
            )
        )
    }

    fun issueBulkCards(
        items: List<BulkCardTarget>,
        cardType: String,
        note: String?,
        tagId: String? = null,
    ): BulkCardsResponse {
        require(cardType == "green" || cardType == "yellow") {
            "Für Sammelvergaben sind nur Grüne oder Gelbe Karten zulässig."
        }
        val resolvedTag = tagId?.let { id -> behaviorTags.firstOrNull { it.id == id } }
        val cleanNote = note?.trim()?.takeIf { it.isNotEmpty() }
        val now = isoString(Instant.now())
        val created = mutableListOf<BulkCreatedCard>()
        for (item in items.take(60)) {
            nextIdCounter += 1
            val cardId = "demo-c-$nextIdCounter"
            cards.add(
                0,
                ClassCardItem(
                    id = cardId, pupilId = item.pupilId, classId = item.classId,
                    teacherId = 1, teacherShort = "MES", teacherName = "Demo Lehrperson",
                    cardType = cardType, tagId = resolvedTag?.id, tagLabel = resolvedTag?.label,
                    note = cleanNote, createdAt = now,
                )
            )
            created.add(
                BulkCreatedCard(
                    id = cardId,
                    pupilId = item.pupilId,
                    classId = item.classId,
                    cardType = cardType,
                    tagId = resolvedTag?.id,
                    tagLabel = resolvedTag?.label,
                    note = cleanNote,
                )
            )
        }
        return BulkCardsResponse(cards = created, alertTriggered = false, alertPupilIds = emptyList())
    }

    fun revokeBulkCards(cardIds: List<String>) {
        val idSet = cardIds.toSet()
        cards.removeAll { it.id in idSet }
    }

    fun updateCardNote(cardId: String, note: String?, tagId: String? = null, includeTagId: Boolean = false) {
        val idx = cards.indexOfFirst { it.id == cardId }
        if (idx < 0) return
        val old = cards[idx]
        val cleanNote = note?.trim()?.takeIf { it.isNotEmpty() }
        val nextTagId = if (includeTagId) tagId?.takeIf { it.isNotBlank() } else old.tagId
        val nextTagLabel = if (includeTagId) {
            nextTagId?.let { id -> behaviorTags.firstOrNull { it.id == id }?.label }
        } else {
            old.tagLabel
        }
        cards[idx] = old.copy(note = cleanNote, tagId = nextTagId, tagLabel = nextTagLabel)
    }

    fun revokeCard(cardId: String) {
        cards.removeAll { it.id == cardId }
    }

    fun sendToTimeout(pupilId: Int, classId: Int, kind: String, taskAssignment: String, tagId: String? = null) {
        nextIdCounter += 1
        val seed = pupilSeeds.firstOrNull { it.id == pupilId }
        val cls = classes.firstOrNull { it.id == classId }
        val resolvedTag = tagId?.let { id -> behaviorTags.firstOrNull { it.id == id } }
        val cleanTask = taskAssignment.trim()
        val storedTask = cleanTask.ifEmpty { resolvedTag?.label ?: if (kind == "cooldown") "Cool-Down" else "" }
        timeouts.add(
            0,
            TimeoutIncident(
                id = "demo-to-$nextIdCounter", pupilId = pupilId, classId = classId,
                sentByTeacherId = 1, sentAt = isoString(Instant.now()), recordedAt = null,
                retroactive = false, taskAssignment = storedTask,
                tagId = resolvedTag?.id, tagLabel = resolvedTag?.label,
                kind = kind, status = "active",
                pupilName = seed?.fullName ?: "Schüler*in", className = cls?.name ?: "3a",
                sentByShort = "MES", sentByName = "Demo Lehrperson", resolvedAt = null, resolutionNote = null,
            )
        )
    }

    fun deleteTimeout(id: String) {
        timeouts.removeAll { it.id == id }
    }

    fun resolveTimeout(id: String, resolutionNote: String?) {
        val idx = timeouts.indexOfFirst { it.id == id }
        if (idx < 0) return
        val old = timeouts[idx]
        timeouts[idx] = old.copy(
            status = "resolved",
            resolvedAt = isoString(Instant.now()),
            resolutionNote = resolutionNote,
        )
    }

    fun checkInTimeout(id: String) {
        val idx = timeouts.indexOfFirst { it.id == id }
        if (idx < 0) return
        val old = timeouts[idx]
        timeouts[idx] = old.copy(
            arrivedAt = isoString(Instant.now()),
            checkedInBy = 1,
            checkedInByShort = "MES",
        )
    }

    fun markTimeoutNoShow(id: String, resolutionNote: String?) {
        val idx = timeouts.indexOfFirst { it.id == id }
        if (idx < 0) return
        val old = timeouts[idx]
        timeouts[idx] = old.copy(
            status = "no_show",
            resolvedAt = isoString(Instant.now()),
            resolutionNote = resolutionNote ?: "Nicht in der Lernwerkstatt erschienen",
        )
    }

    fun saveEvaluation(pupilId: Int, classId: Int, subjectCode: String, rank: String, submit: Boolean) {
        val idx = evaluations.indexOfFirst {
            it.pupilId == pupilId && it.subjectCode.equals(subjectCode, ignoreCase = true)
        }
        if (idx >= 0) {
            val old = evaluations[idx]
            evaluations[idx] = old.copy(
                classId = classId,
                proposedStatus = rank,
                isSubmitted = if (submit) true else old.isSubmitted,
            )
        } else {
            nextIdCounter += 1
            evaluations.add(
                Evaluation(
                    id = "demo-e-$nextIdCounter", roundId = "demo-r1", pupilId = pupilId,
                    classId = classId, subjectCode = subjectCode, teacherId = 1,
                    proposedStatus = rank, nextStep = null, comment = null,
                    isSubmitted = submit, items = emptyList(),
                )
            )
        }
    }

    fun reopenEvaluation(pupilId: Int, subjectCode: String) {
        val idx = evaluations.indexOfFirst {
            it.pupilId == pupilId && it.subjectCode.equals(subjectCode, ignoreCase = true)
        }
        if (idx >= 0) {
            evaluations[idx] = evaluations[idx].copy(isSubmitted = false)
        }
    }
    // MARK: - Helpers

    private fun buildPupilWithData(seed: DemoPupilSeed): PupilWithData {
        val pCards = cards.filter { it.pupilId == seed.id }
        val g = pCards.count { it.cardType == "green" }
        val y = pCards.count { it.cardType == "yellow" }
        val r = pCards.count { it.cardType == "red" }
        val demotions = r + (y / 3)
        val pEvals = evaluations.filter { it.pupilId == seed.id }
        return PupilWithData(
            id = seed.id, classId = seed.classId, fullName = seed.fullName, isArchived = false,
            evaluations = pEvals, cards = null,
            greenCardCount = g, yellowCardCount = y, redCardCount = r,
            rankDemotionSteps = demotions, finalRank = seed.baseRank,
        )
    }

    private fun computeStage(green: Int, yellow: Int, red: Int, timeout: Int): PupilStageCalculation {
        val consequence = minOf(4, red + timeout + (if (yellow >= 3) 1 else 0))
        val positive = if (green >= 3) 1 else 0
        val level = if (consequence > 0) consequence else positive
        val title = if (level > 0 && consequence > 0) "Stufe $level (Rückmeldung)" else if (positive > 0) "Auszeichnung" else "Regelkonform"
        val grade = if (level >= 3) "Wenig zufriedenstellend" else if (level >= 1) "Zufriedenstellend" else "Sehr zufriedenstellend"
        return PupilStageCalculation(
            currentStage = level,
            positiveStage = positive,
            consequenceStage = consequence,
            stageInfo = BehaviorStageInfo(
                level = level, title = title,
                type = if (consequence > 0) "consequence" else "positive",
                description = "Demo-Verhaltensstufe für die Überprüfung im Schulalltag.",
                thresholdLabel = "Demo", defaultGrade = grade,
            ),
            behaviorGrade = grade,
            stats = BehaviorStageStats(green, yellow, red, timeout),
        )
    }

    private fun isWithinDateRange(isoTimestamp: String, startDate: String?, endDate: String?): Boolean {
        if (startDate.isNullOrBlank() && endDate.isNullOrBlank()) return true
        val dayKey = isoTimestamp.take(10)
        if (dayKey.length < 10) return true
        if (!startDate.isNullOrBlank() && dayKey < startDate) return false
        if (!endDate.isNullOrBlank() && dayKey > endDate) return false
        return true
    }

    private fun isoString(instant: Instant): String {
        // ISO-8601 with milliseconds, like ISO8601DateFormatter [.withInternetDateTime, .withFractionalSeconds]
        val base = instant.truncatedTo(ChronoUnit.MILLIS).toString()
        return base
    }
}
