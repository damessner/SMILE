import Foundation

/// Interactive in-memory backend used exclusively when an Apple App Review
/// reviewer signs in with the dedicated demo credentials (`demoUsername`).
/// Normal teacher accounts always authenticate against the school server.
@MainActor
final class DemoReviewService {
    static let demoUsername = "apple-review"
    static let demoPassword = "SmileReview2026!"

    static func matchesCredentials(username: String, password: String) -> Bool {
        username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == demoUsername
            && password == demoPassword
    }

    let demoUser = User(
        id: "demo-review-user",
        username: demoUsername,
        role: "teacher",
        teacherId: 1,
        teacher: TeacherInfo(id: 1, shortName: "MES", fullName: "Demo Lehrperson"),
        mustChangePassword: false,
        viewAs: false,
        actUsername: nil,
        schoolWideBehaviour: true
    )

    private struct DemoPupilSeed {
        let id: Int
        let classId: Int
        let fullName: String
        let baseRank: String
    }

    private let classes: [SchoolClass] = [
        SchoolClass(
            id: 1,
            name: "3a",
            grade: 7,
            headTeacher1: "MES",
            headTeacher2: "HUB",
            canAccessRaster: true,
            canRate: true,
            isKv: true,
            mySubjects: [
                SubjectAssignment(code: "D", name: "Deutsch", isCoreSmile: true, hours: 4),
                SubjectAssignment(code: "M", name: "Mathematik", isCoreSmile: true, hours: 4)
            ]
        ),
        SchoolClass(
            id: 2,
            name: "3b",
            grade: 7,
            headTeacher1: "SCH",
            headTeacher2: "MAY",
            canAccessRaster: true,
            canRate: true,
            isKv: false,
            mySubjects: [
                SubjectAssignment(code: "D", name: "Deutsch", isCoreSmile: true, hours: 4)
            ]
        )
    ]

    private let pupilSeeds: [DemoPupilSeed] = [
        DemoPupilSeed(id: 101, classId: 1, fullName: "Muster Anna", baseRank: "Meister"),
        DemoPupilSeed(id: 102, classId: 1, fullName: "Beispiel Lukas", baseRank: "Geselle"),
        DemoPupilSeed(id: 103, classId: 1, fullName: "Demo Sophie", baseRank: "Meister"),
        DemoPupilSeed(id: 104, classId: 1, fullName: "Probe Noah", baseRank: "Lehrling"),
        DemoPupilSeed(id: 201, classId: 2, fullName: "Vorlage Mia", baseRank: "Meister"),
        DemoPupilSeed(id: 202, classId: 2, fullName: "Test Jonas", baseRank: "Geselle")
    ]

    private var cards: [ClassCardItem] = []
    private var timeouts: [TimeoutIncident] = []
    private var evaluations: [Evaluation] = []
    private var behaviorActionsByPupil: [Int: [PupilBehaviorActionItem]] = [:]
    private var escalations: [TimeoutEscalationItem] = []
    private var nextIdCounter = 100

    private let demoStages: [BehaviorStageInfo] = [
        BehaviorStageInfo(level: 4, title: "Schriftliche Lobmitteilung", type: "green", description: "Schriftliche Würdigung im Mitteilungsheft.", thresholdLabel: "4 Grüne Karten", defaultGrade: "Sehr gut"),
        BehaviorStageInfo(level: 3, title: "Anerkennung vor der Klasse", type: "green", description: "Öffentliches Lob vor der Klasse.", thresholdLabel: "3 Grüne Karten", defaultGrade: "Sehr gut"),
        BehaviorStageInfo(level: 2, title: "Gespräch Lehrkraft + Schüler/in", type: "green", description: "Positives Vieraugengespräch.", thresholdLabel: "2 Grüne Karten", defaultGrade: "Sehr gut"),
        BehaviorStageInfo(level: 1, title: "Lob", type: "green", description: "Direktes verbales Lob im Unterricht.", thresholdLabel: "1 Grüne Karte", defaultGrade: "Gut"),
        BehaviorStageInfo(level: 0, title: "Regulärer Schulalltag (Neutrale Basis)", type: "neutral", description: "Zuverlässiges Regelverhalten.", thresholdLabel: "Regulärer Status", defaultGrade: "Gut"),
        BehaviorStageInfo(level: -1, title: "Ermahnung und Zurechtweisung", type: "red", description: "Mündliche Verwarnung.", thresholdLabel: "1 Gelbe Karte", defaultGrade: "Gut"),
        BehaviorStageInfo(level: -2, title: "Gespräch Lehrkraft + Schüler/in", type: "red", description: "Klärendes Einzelgespräch.", thresholdLabel: "2 Gelbe Karten", defaultGrade: "Zufriedenstellend"),
        BehaviorStageInfo(level: -3, title: "Eintrag ins Mitteilungsheft", type: "red", description: "Dokumentierte Benachrichtigung der Eltern.", thresholdLabel: "3 Gelbe Karten", defaultGrade: "Zufriedenstellend"),
        BehaviorStageInfo(level: -4, title: "Gespräch Lehrkraft + Eltern + Schüler/in", type: "red", description: "Einberufung eines Elterngesprächs.", thresholdLabel: "4 Gelbe Karten", defaultGrade: "Zufriedenstellend"),
        BehaviorStageInfo(level: -5, title: "Wiedergutmachung, Aufträge f.d. Gemeinschaft", type: "red", description: "Pädagogischer Arbeitsauftrag oder Dienst.", thresholdLabel: "1 Rote Karte oder 1 Time-Out", defaultGrade: "Wenig zufriedenstellend"),
    ]

    private let behaviorTags: [BehaviorTag] = [
        BehaviorTag(id: "demo-tag-g1", targetType: "green", label: "Vorbildliche Mitarbeit", isActive: true, sortOrder: 1),
        BehaviorTag(id: "demo-tag-g2", targetType: "green", label: "Hilfsbereitschaft", isActive: true, sortOrder: 2),
        BehaviorTag(id: "demo-tag-g3", targetType: "green", label: "Tolle Gruppenarbeit", isActive: true, sortOrder: 3),
        BehaviorTag(id: "demo-tag-g4", targetType: "green", label: "Verantwortungsbewusst", isActive: true, sortOrder: 4),
        BehaviorTag(id: "demo-tag-y1", targetType: "yellow", label: "Unterrichtsstörung", isActive: true, sortOrder: 1),
        BehaviorTag(id: "demo-tag-y2", targetType: "yellow", label: "Arbeitsmaterial vergessen", isActive: true, sortOrder: 2),
        BehaviorTag(id: "demo-tag-y3", targetType: "yellow", label: "Regelverstoß", isActive: true, sortOrder: 3),
        BehaviorTag(id: "demo-tag-y4", targetType: "yellow", label: "Handy im Unterricht", isActive: true, sortOrder: 4),
        BehaviorTag(id: "demo-tag-r1", targetType: "red", label: "Schwere Unterrichtsstörung", isActive: true, sortOrder: 1),
        BehaviorTag(id: "demo-tag-r2", targetType: "red", label: "Respektloses Verhalten", isActive: true, sortOrder: 2),
        BehaviorTag(id: "demo-tag-r3", targetType: "red", label: "Gefährdung anderer", isActive: true, sortOrder: 3),
        BehaviorTag(id: "demo-tag-t1", targetType: "timeout", label: "Wiederholte Störung", isActive: true, sortOrder: 1),
        BehaviorTag(id: "demo-tag-t2", targetType: "timeout", label: "Arbeitsverweigerung", isActive: true, sortOrder: 2),
        BehaviorTag(id: "demo-tag-t3", targetType: "timeout", label: "Konflikt in der Klasse", isActive: true, sortOrder: 3),
        BehaviorTag(id: "demo-tag-c1", targetType: "cooldown", label: "Kurze Auszeit benötigt", isActive: true, sortOrder: 1),
        BehaviorTag(id: "demo-tag-c2", targetType: "cooldown", label: "Überforderung / Unruhe", isActive: true, sortOrder: 2),
        BehaviorTag(id: "demo-tag-sa1", targetType: "stage_action", label: "Reflexionsgespräch", isActive: true, sortOrder: 1),
        BehaviorTag(id: "demo-tag-sa2", targetType: "stage_action", label: "Mitteilungsheft-Eintrag", isActive: true, sortOrder: 2),
        BehaviorTag(id: "demo-tag-sa3", targetType: "stage_action", label: "Elterngespräch", isActive: true, sortOrder: 3),
        BehaviorTag(id: "demo-tag-sa4", targetType: "stage_action", label: "Verhaltensvereinbarung", isActive: true, sortOrder: 4),
        BehaviorTag(id: "demo-tag-sa5", targetType: "stage_action", label: "Lob / Auszeichnung", isActive: true, sortOrder: 5),
    ]

    init() {
        reset()
    }

    func reset() {
        let now = isoString(Date())
        let earlier = isoString(Date().addingTimeInterval(-3600))
        let yesterday = isoString(Date().addingTimeInterval(-86400))
        let twoDaysAgo = isoString(Date().addingTimeInterval(-2 * 86400))
        let fourDaysAgo = isoString(Date().addingTimeInterval(-4 * 86400))
        let tomorrowAfternoon = isoString(Date().addingTimeInterval(86400))

        cards = [
            ClassCardItem(
                id: "demo-c-1",
                pupil_id: 101,
                class_id: 1,
                teacher_id: 1,
                teacher_short: "MES",
                teacher_name: "Demo Lehrperson",
                card_type: "green",
                tag_id: "demo-tag-g2",
                tag_label: "Hilfsbereitschaft",
                note: "Sehr hilfsbereit in der Gruppenarbeit",
                created_at: yesterday
            ),
            ClassCardItem(
                id: "demo-c-2",
                pupil_id: 101,
                class_id: 1,
                teacher_id: 1,
                teacher_short: "MES",
                teacher_name: "Demo Lehrperson",
                card_type: "green",
                tag_id: "demo-tag-g1",
                tag_label: "Vorbildliche Mitarbeit",
                note: "Vorbildliche Mitarbeit im Unterricht",
                created_at: earlier
            ),
            ClassCardItem(
                id: "demo-c-3",
                pupil_id: 102,
                class_id: 1,
                teacher_id: 1,
                teacher_short: "MES",
                teacher_name: "Demo Lehrperson",
                card_type: "yellow",
                tag_id: "demo-tag-y2",
                tag_label: "Arbeitsmaterial vergessen",
                note: "Mathebuch vergessen",
                created_at: yesterday
            ),
            ClassCardItem(
                id: "demo-c-4",
                pupil_id: 201,
                class_id: 2,
                teacher_id: 1,
                teacher_short: "MES",
                teacher_name: "Demo Lehrperson",
                card_type: "green",
                tag_id: nil,
                tag_label: nil,
                note: "Referat sauber vorbereitet",
                created_at: now
            )
        ]

        timeouts = [
            TimeoutIncident(
                id: "demo-to-1",
                pupil_id: 104,
                class_id: 1,
                sent_by_teacher_id: 1,
                sent_at: earlier,
                recorded_at: nil,
                retroactive: false,
                task_assignment: "Arbeitsauftrag S. 42 Nr. 1–4 selbstständig fertigstellen",
                tag_id: "demo-tag-t1",
                tag_label: "Wiederholte Störung",
                kind: "timeout",
                status: "active",
                arrived_at: nil,
                checked_in_by: nil,
                checked_in_by_short: nil,
                pupil_name: "Probe Noah",
                class_name: "3a",
                sent_by_short: "MES",
                sent_by_name: "Demo Lehrperson",
                resolved_at: nil,
                resolution_note: nil
            ),
            TimeoutIncident(
                id: "demo-to-2",
                pupil_id: 202,
                class_id: 2,
                sent_by_teacher_id: 1,
                sent_at: yesterday,
                recorded_at: nil,
                retroactive: false,
                task_assignment: "Reflexionsbogen ausgefüllt",
                tag_id: "demo-tag-t2",
                tag_label: "Arbeitsverweigerung",
                kind: "timeout",
                status: "resolved",
                arrived_at: yesterday,
                checked_in_by: 1,
                checked_in_by_short: "MES",
                pupil_name: "Test Jonas",
                class_name: "3b",
                sent_by_short: "MES",
                sent_by_name: "Demo Lehrperson",
                resolved_at: earlier,
                resolution_note: "Aufgabe vollständig erledigt"
            )
        ]

        evaluations = [
            Evaluation(id: "demo-e-101-d", roundId: "demo-r1", pupilId: 101, classId: 1, subjectCode: "D", teacherId: 1, proposedStatus: "Meister", nextStep: nil, comment: nil, isSubmitted: true, items: []),
            Evaluation(id: "demo-e-101-m", roundId: "demo-r1", pupilId: 101, classId: 1, subjectCode: "M", teacherId: 1, proposedStatus: "Meister", nextStep: nil, comment: nil, isSubmitted: true, items: []),
            Evaluation(id: "demo-e-102-d", roundId: "demo-r1", pupilId: 102, classId: 1, subjectCode: "D", teacherId: 1, proposedStatus: "Geselle", nextStep: nil, comment: nil, isSubmitted: false, items: []),
            Evaluation(id: "demo-e-103-d", roundId: "demo-r1", pupilId: 103, classId: 1, subjectCode: "D", teacherId: 1, proposedStatus: "Meister", nextStep: nil, comment: nil, isSubmitted: false, items: []),
            Evaluation(id: "demo-e-201-d", roundId: "demo-r1", pupilId: 201, classId: 2, subjectCode: "D", teacherId: 1, proposedStatus: "Meister", nextStep: nil, comment: nil, isSubmitted: true, items: [])
        ]

        behaviorActionsByPupil = [:]
        for seed in pupilSeeds {
            behaviorActionsByPupil[seed.id] = [
                PupilBehaviorActionItem(
                    id: "demo-act-seed-\(seed.id)",
                    stage_level: seed.id == 102 ? -1 : 1,
                    stage_title: seed.id == 102 ? "Ermahnung und Zurechtweisung" : "Lob",
                    status: "completed",
                    action_date: yesterday,
                    teacher_id: 1,
                    tag_id: seed.id == 102 ? "demo-tag-sa1" : "demo-tag-sa5",
                    tag_label: seed.id == 102 ? "Reflexionsgespräch" : "Lob / Auszeichnung",
                    notes: "Beispiel-Maßnahme im Demo-Modus",
                    teacher_short: "MES",
                    teacher_name: "Demo Lehrperson",
                    created_at: yesterday
                )
            ]
        }

        escalations = [
            TimeoutEscalationItem(
                id: nil,
                pupilId: 104,
                pupilName: "Probe Noah",
                classId: 1,
                className: "3a",
                milestoneCount: 3,
                totalTimeouts: 3,
                status: EscalationStatus.open.rawValue,
                handledAt: nil,
                handledByShort: nil,
                handledByName: nil,
                notes: nil,
                parentContactedAt: nil,
                contactChannel: nil,
                contactAttempts: 0,
                scheduledFor: nil,
                completedAt: nil,
                reopenedAt: nil,
                reopenedBy: nil,
                reopenedByShort: nil,
                reopenReason: nil,
                updatedAt: nil,
                timeoutsHistory: [
                    EscalationTimeoutHistoryRow(
                        id: "demo-to-1",
                        pupilId: 104,
                        sentAt: earlier,
                        taskAssignment: "Arbeitsauftrag S. 42 Nr. 1–4 selbstständig fertigstellen",
                        status: "active",
                        resolvedAt: nil,
                        sentByShort: "MES"
                    ),
                    EscalationTimeoutHistoryRow(
                        id: "demo-to-1b",
                        pupilId: 104,
                        sentAt: twoDaysAgo,
                        taskAssignment: "Reflexionsbogen ausfüllen",
                        status: "resolved",
                        resolvedAt: yesterday,
                        sentByShort: "HUB"
                    ),
                    EscalationTimeoutHistoryRow(
                        id: "demo-to-1c",
                        pupilId: 104,
                        sentAt: fourDaysAgo,
                        taskAssignment: "Übungsblatt Bruchrechnen abschließen",
                        status: "resolved",
                        resolvedAt: fourDaysAgo,
                        sentByShort: "MES"
                    )
                ]
            ),
            TimeoutEscalationItem(
                id: "demo-esc-202-3",
                pupilId: 202,
                pupilName: "Test Jonas",
                classId: 2,
                className: "3b",
                milestoneCount: 3,
                totalTimeouts: 4,
                status: EscalationStatus.scheduled.rawValue,
                handledAt: yesterday,
                handledByShort: "MED",
                handledByName: "Schulleitung Demo",
                notes: "Mutter telefonisch informiert, Nachholtermin vereinbart",
                parentContactedAt: yesterday,
                contactChannel: EscalationContactChannel.phone.rawValue,
                contactAttempts: 1,
                scheduledFor: tomorrowAfternoon,
                completedAt: nil,
                reopenedAt: nil,
                reopenedBy: nil,
                reopenedByShort: nil,
                reopenReason: nil,
                updatedAt: yesterday,
                timeoutsHistory: [
                    EscalationTimeoutHistoryRow(
                        id: "demo-to-2",
                        pupilId: 202,
                        sentAt: yesterday,
                        taskAssignment: "Reflexionsbogen ausgefüllt",
                        status: "resolved",
                        resolvedAt: earlier,
                        sentByShort: "MES"
                    ),
                    EscalationTimeoutHistoryRow(
                        id: "demo-to-2b",
                        pupilId: 202,
                        sentAt: twoDaysAgo,
                        taskAssignment: "Textverständnis S. 18 bearbeiten",
                        status: "resolved",
                        resolvedAt: twoDaysAgo,
                        sentByShort: "SCH"
                    ),
                    EscalationTimeoutHistoryRow(
                        id: "demo-to-2c",
                        pupilId: 202,
                        sentAt: fourDaysAgo,
                        taskAssignment: "Vokabelübung Unit 3",
                        status: "resolved",
                        resolvedAt: fourDaysAgo,
                        sentByShort: "MAY"
                    )
                ]
            ),
            TimeoutEscalationItem(
                id: "demo-esc-102-3",
                pupilId: 102,
                pupilName: "Beispiel Lukas",
                classId: 1,
                className: "3a",
                milestoneCount: 3,
                totalTimeouts: 3,
                status: EscalationStatus.completed.rawValue,
                handledAt: yesterday,
                handledByShort: "MED",
                handledByName: "Schulleitung Demo",
                notes: "Elterngespräch und Nachholtermin erfolgreich absolviert",
                parentContactedAt: twoDaysAgo,
                contactChannel: EscalationContactChannel.inPerson.rawValue,
                contactAttempts: 2,
                scheduledFor: yesterday,
                completedAt: yesterday,
                reopenedAt: nil,
                reopenedBy: nil,
                reopenedByShort: nil,
                reopenReason: nil,
                updatedAt: yesterday,
                timeoutsHistory: [
                    EscalationTimeoutHistoryRow(
                        id: "demo-to-3a",
                        pupilId: 102,
                        sentAt: twoDaysAgo,
                        taskAssignment: "Mathe-Aufgaben nacharbeiten",
                        status: "resolved",
                        resolvedAt: twoDaysAgo,
                        sentByShort: "MES"
                    ),
                    EscalationTimeoutHistoryRow(
                        id: "demo-to-3b",
                        pupilId: 102,
                        sentAt: fourDaysAgo,
                        taskAssignment: "Deutsch-Arbeitsblatt fertigstellen",
                        status: "resolved",
                        resolvedAt: fourDaysAgo,
                        sentByShort: "HUB"
                    )
                ]
            )
        ]

        nextIdCounter = 100
    }

    // MARK: - Queries

    func getCurrentTimetable() -> TimetableResponse {
        let current = TimetableLesson(
            id: 1,
            classId: 1,
            className: "3a",
            teacherId: 1,
            teacherShort: "MES",
            subjectCode: "D",
            subjectName: "Deutsch",
            room: "R204",
            dayOfWeek: 2,
            period: 3
        )
        return TimetableResponse(
            isTeacher: true,
            dayOfWeek: 2,
            period: 3,
            periodInfo: PeriodInfo(period: 3, start: "09:50", end: "10:40", label: "3. Stunde"),
            isSchoolHours: true,
            currentLesson: current,
            nextLesson: nil,
            todayLessons: [current],
            weekLessonsCount: 22
        )
    }

    func getClasses() -> [SchoolClass] {
        classes
    }

    func getClassPupils(classId: Int) -> ClassPupilsResponse {
        let schoolClass = classes.first(where: { $0.id == classId }) ?? classes[0]
        let list = pupilSeeds
            .filter { $0.classId == classId }
            .map { buildPupilWithData($0) }

        return ClassPupilsResponse(
            pupils: list,
            canAccessRaster: schoolClass.canAccessRaster,
            canRate: schoolClass.canRate,
            isKv: schoolClass.isKv,
            mySubjects: schoolClass.mySubjects,
            submissionDeadline: "2026-12-18T12:00:00.000Z",
            isLockedByConference: false
        )
    }

    func getBehaviorTags(targetType: String? = nil) -> [BehaviorTag] {
        guard let targetType = targetType, !targetType.isEmpty else {
            return behaviorTags
        }
        return behaviorTags.filter { $0.targetType == targetType || $0.targetType == "all" }
    }

    func getClassCards(classId: Int) -> [ClassCardItem] {
        cards.filter { $0.class_id == classId }
    }

    func getClassTimeouts(classId: Int) -> [TimeoutIncident] {
        timeouts.filter { $0.class_id == classId }
    }

    func getActiveTimeouts() -> [TimeoutIncident] {
        timeouts.filter { $0.status == "active" }
    }

    func getTimeoutHistory() -> [TimeoutIncident] {
        timeouts.filter { $0.status == "resolved" }
    }

    func getTimeoutHistoryPage(
        q: String? = nil,
        from: String? = nil,
        to: String? = nil,
        limit: Int = 50,
        offset: Int = 0
    ) -> TimeoutHistoryPage {
        let needle = q?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let filtered = timeouts.filter { item in
            guard item.status != "active" else { return false }
            if let needle, !needle.isEmpty {
                let name = (item.pupil_name ?? "").lowercased()
                if !name.contains(needle) { return false }
            }
            return isInDateRange(item.sent_at, startDate: from, endDate: to)
        }
        let safeOffset = max(0, offset)
        let safeLimit = min(max(1, limit), 200)
        let pageItems: [TimeoutIncident]
        if safeOffset < filtered.count {
            let end = min(filtered.count, safeOffset + safeLimit)
            pageItems = Array(filtered[safeOffset..<end])
        } else {
            pageItems = []
        }
        return TimeoutHistoryPage(
            items: pageItems,
            total: filtered.count,
            limit: safeLimit,
            offset: safeOffset,
            hasMore: safeOffset + pageItems.count < filtered.count
        )
    }

    func getStatistics(classId: String, startDate: String? = nil, endDate: String? = nil) -> StatisticsResponse {
        let filterClassId = Int(classId)
        let dateCards = cards.filter { isInDateRange($0.created_at, startDate: startDate, endDate: endDate) }
        let dateTimeouts = timeouts.filter { isInDateRange($0.sent_at, startDate: startDate, endDate: endDate) }

        let scopedCards = filterClassId == nil ? dateCards : dateCards.filter { $0.class_id == filterClassId }
        let scopedTimeouts = filterClassId == nil ? dateTimeouts : dateTimeouts.filter { $0.class_id == filterClassId }

        let green = scopedCards.filter { $0.card_type == "green" }.count
        let yellow = scopedCards.filter { $0.card_type == "yellow" }.count
        let red = scopedCards.filter { $0.card_type == "red" }.count
        let cooldown = scopedCards.filter { $0.card_type == "cooldown" }.count + scopedTimeouts.filter { $0.kind == "cooldown" }.count
        let timeout = scopedTimeouts.filter { $0.kind != "cooldown" }.count

        let summary = CardsSummary(
            totals: CardsSummaryTotals(
                green: green,
                yellow: yellow,
                red: red,
                cooldown: cooldown,
                timeout: timeout,
                total: green + yellow + red + cooldown + timeout
            ),
            incidentsByDayOfWeek: [
                IncidentByDayOfWeek(day: 1, dayName: "Mo", count: max(0, yellow)),
                IncidentByDayOfWeek(day: 2, dayName: "Di", count: max(0, timeout)),
                IncidentByDayOfWeek(day: 3, dayName: "Mi", count: max(0, green / 2)),
                IncidentByDayOfWeek(day: 4, dayName: "Do", count: scopedCards.isEmpty ? 0 : 1),
                IncidentByDayOfWeek(day: 5, dayName: "Fr", count: scopedCards.isEmpty ? 0 : 1)
            ],
            incidentsByPeriod: [
                IncidentByPeriod(period: 1, label: "1. Std", time: "07:50", count: scopedCards.isEmpty ? 0 : 1),
                IncidentByPeriod(period: 2, label: "2. Std", time: "08:45", count: scopedCards.isEmpty ? 0 : 2),
                IncidentByPeriod(period: 3, label: "3. Std", time: "09:50", count: max(0, timeout))
            ]
        )

        let breakdown: [ClassBreakdownItem] = classes.map { cls in
            let cCards = dateCards.filter { $0.class_id == cls.id }
            let cTos = dateTimeouts.filter { $0.class_id == cls.id }
            let g = cCards.filter { $0.card_type == "green" }.count
            let y = cCards.filter { $0.card_type == "yellow" }.count
            let r = cCards.filter { $0.card_type == "red" }.count
            let cd = cCards.filter { $0.card_type == "cooldown" }.count + cTos.filter { $0.kind == "cooldown" }.count
            let to = cTos.filter { $0.kind != "cooldown" }.count
            return ClassBreakdownItem(
                classId: cls.id,
                className: cls.name,
                grade: cls.grade ?? 7,
                pupilCount: pupilSeeds.filter { $0.classId == cls.id }.count,
                green: g,
                yellow: y,
                red: r,
                cooldown: cd,
                timeout: to,
                totalCards: g + y + r,
                totalIncidents: to + cd
            )
        }

        let pupilStats: [PupilCardStat] = pupilSeeds
            .filter { filterClassId == nil || $0.classId == filterClassId }
            .map { seed in
                let pCards = dateCards.filter { $0.pupil_id == seed.id }
                let pTos = dateTimeouts.filter { $0.pupil_id == seed.id }
                let cls = classes.first(where: { $0.id == seed.classId })
                let g = pCards.filter { $0.card_type == "green" }.count
                let y = pCards.filter { $0.card_type == "yellow" }.count
                let r = pCards.filter { $0.card_type == "red" }.count
                let cd = pCards.filter { $0.card_type == "cooldown" }.count + pTos.filter { $0.kind == "cooldown" }.count
                let to = pTos.filter { $0.kind != "cooldown" }.count
                return PupilCardStat(
                    id: seed.id,
                    fullName: seed.fullName,
                    classId: seed.classId,
                    className: cls?.name ?? "3a",
                    grade: cls?.grade ?? 7,
                    green: g,
                    yellow: y,
                    red: r,
                    timeout: to,
                    cooldown: cd,
                    total: g + y + r + to + cd
                )
            }

        return StatisticsResponse(
            classes: classes.map { StatClassOption(id: $0.id, name: $0.name, grade: $0.grade ?? 7) },
            cardsSummary: summary,
            classBreakdown: breakdown,
            pupilCardStats: pupilStats
        )
    }

    func getBehaviorOverview() -> BehaviorOverview {
        let overviewPupils: [BehaviorOverviewPupil] = pupilSeeds.map { seed in
            let cls = classes.first(where: { $0.id == seed.classId })
            let pCards = cards.filter { $0.pupil_id == seed.id }
            let pTos = timeouts.filter { $0.pupil_id == seed.id }
            let active = pTos.first(where: { $0.status == "active" })
            let g = pCards.filter { $0.card_type == "green" }.count
            let y = pCards.filter { $0.card_type == "yellow" }.count
            let r = pCards.filter { $0.card_type == "red" }.count
            let cd = pCards.filter { $0.card_type == "cooldown" }.count + pTos.filter { $0.kind == "cooldown" }.count
            let to = pTos.filter { $0.kind != "cooldown" }.count
            let stage = computeStage(green: g, yellow: y, red: r, timeout: to)

            return BehaviorOverviewPupil(
                id: seed.id,
                fullName: seed.fullName,
                classId: seed.classId,
                className: cls?.name ?? "3a",
                grade: cls?.grade ?? 7,
                rank: buildPupilWithData(seed).effectiveRank().rawValue,
                stage: BehaviorOverviewStage(
                    level: stage.currentStage,
                    title: stage.stageInfo.title,
                    type: stage.stageInfo.type,
                    behaviorGrade: stage.behaviorGrade
                ),
                counts: BehaviorOverviewCounts(
                    green: g,
                    yellow: y,
                    red: r,
                    timeout: to,
                    cooldown: cd
                ),
                activeIncident: active.map {
                    BehaviorOverviewIncident(
                        id: $0.id,
                        kind: $0.kind ?? "timeout",
                        sentAt: $0.sent_at,
                        taskAssignment: $0.task_assignment
                    )
                },
                canRecord: true
            )
        }

        return BehaviorOverview(
            schoolWide: true,
            classes: classes.map { StatClassOption(id: $0.id, name: $0.name, grade: $0.grade ?? 7) },
            pupils: overviewPupils
        )
    }

    func getPupilBehaviorProfile(pupilId: Int) -> PupilBehaviorProfile {
        let seed = pupilSeeds.first(where: { $0.id == pupilId }) ?? pupilSeeds[0]
        let cls = classes.first(where: { $0.id == seed.classId })
        let pCards = cards.filter { $0.pupil_id == seed.id }
        let pTos = timeouts.filter { $0.pupil_id == seed.id }

        let g = pCards.filter { $0.card_type == "green" }.count
        let y = pCards.filter { $0.card_type == "yellow" }.count
        let r = pCards.filter { $0.card_type == "red" }.count
        let to = pTos.filter { $0.kind != "cooldown" }.count
        let calculation = computeStage(green: g, yellow: y, red: r, timeout: to)
        let effective = buildPupilWithData(seed).effectiveRank().rawValue

        return PupilBehaviorProfile(
            pupil: PupilBehaviorProfileSummary(
                id: seed.id,
                fullName: seed.fullName,
                classId: seed.classId,
                className: cls?.name ?? "3a",
                currentRank: effective
            ),
            stages: demoStages,
            calculation: calculation,
            actions: behaviorActionsByPupil[seed.id] ?? []
        )
    }

    func savePupilBehaviorAction(
        pupilId: Int,
        stageLevel: Int,
        stageTitle: String,
        notes: String? = nil,
        tagId: String? = nil,
        status: String = "completed"
    ) {
        nextIdCounter += 1
        let resolvedTag = tagId.flatMap { id in behaviorTags.first(where: { $0.id == id }) }
        let trimmedNotes = notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        let storedNotes = (trimmedNotes?.isEmpty == false) ? String(trimmedNotes!.prefix(1000)) : nil
        let now = isoString(Date())
        let item = PupilBehaviorActionItem(
            id: "demo-act-\(nextIdCounter)",
            stage_level: stageLevel,
            stage_title: stageTitle,
            status: status,
            action_date: now,
            teacher_id: demoUser.teacherId ?? 1,
            tag_id: resolvedTag?.id,
            tag_label: resolvedTag?.label,
            notes: storedNotes,
            teacher_short: demoUser.shortBadge,
            teacher_name: demoUser.displayName,
            created_at: now
        )
        var existing = behaviorActionsByPupil[pupilId] ?? []
        existing.insert(item, at: 0)
        behaviorActionsByPupil[pupilId] = existing
    }

    func deletePupilBehaviorAction(pupilId: Int, actionId: String) {
        behaviorActionsByPupil[pupilId]?.removeAll { $0.id == actionId }
    }

    // MARK: - Mutations

    func issueCard(pupilId: Int, classId: Int, cardType: String, note: String?, tagId: String? = nil) {
        nextIdCounter += 1
        let resolvedTag = tagId.flatMap { id in behaviorTags.first(where: { $0.id == id }) }
        cards.insert(
            ClassCardItem(
                id: "demo-c-\(nextIdCounter)",
                pupil_id: pupilId,
                class_id: classId,
                teacher_id: 1,
                teacher_short: "MES",
                teacher_name: "Demo Lehrperson",
                card_type: cardType,
                tag_id: resolvedTag?.id,
                tag_label: resolvedTag?.label,
                note: (note?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false) ? note?.trimmingCharacters(in: .whitespacesAndNewlines) : nil,
                created_at: isoString(Date())
            ),
            at: 0
        )
    }

    func issueBulkCards(
        items: [BulkCardTarget],
        cardType: String,
        note: String?,
        tagId: String? = nil
    ) -> BulkCardsResponse {
        guard cardType == "green" || cardType == "yellow" else {
            return BulkCardsResponse(cards: [], alertTriggered: false, alertPupilIds: [])
        }
        let resolvedTag = tagId.flatMap { id in behaviorTags.first(where: { $0.id == id }) }
        let cleanNote = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        let storedNote = (cleanNote?.isEmpty == false) ? cleanNote : nil
        let now = isoString(Date())
        var created: [BulkCreatedCard] = []

        for item in items.prefix(60) {
            nextIdCounter += 1
            let cardId = "demo-c-\(nextIdCounter)"
            cards.insert(
                ClassCardItem(
                    id: cardId,
                    pupil_id: item.pupilId,
                    class_id: item.classId,
                    teacher_id: 1,
                    teacher_short: "MES",
                    teacher_name: "Demo Lehrperson",
                    card_type: cardType,
                    tag_id: resolvedTag?.id,
                    tag_label: resolvedTag?.label,
                    note: storedNote,
                    created_at: now
                ),
                at: 0
            )
            created.append(
                BulkCreatedCard(
                    id: cardId,
                    pupilId: item.pupilId,
                    classId: item.classId,
                    cardType: cardType,
                    tagId: resolvedTag?.id,
                    tagLabel: resolvedTag?.label,
                    note: storedNote
                )
            )
        }

        return BulkCardsResponse(cards: created, alertTriggered: false, alertPupilIds: [])
    }

    func revokeBulkCards(cardIds: [String]) {
        let idSet = Set(cardIds)
        cards.removeAll { idSet.contains($0.id) }
    }

    @discardableResult
    func updateCardNote(cardId: String, note: String?, tagId: String? = nil, updateTag: Bool = false) -> ClassCardItem? {
        guard let idx = cards.firstIndex(where: { $0.id == cardId }) else { return nil }
        let old = cards[idx]
        let trimmed = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        let finalNote = (trimmed?.isEmpty == false) ? trimmed : nil
        let nextTagId: String?
        let nextTagLabel: String?
        if updateTag {
            let resolved = tagId.flatMap { id in behaviorTags.first(where: { $0.id == id }) }
            nextTagId = resolved?.id
            nextTagLabel = resolved?.label
        } else {
            nextTagId = old.tag_id
            nextTagLabel = old.tag_label
        }
        let updated = ClassCardItem(
            id: old.id,
            pupil_id: old.pupil_id,
            class_id: old.class_id,
            teacher_id: old.teacher_id,
            teacher_short: old.teacher_short,
            teacher_name: old.teacher_name,
            card_type: old.card_type,
            tag_id: nextTagId,
            tag_label: nextTagLabel,
            note: finalNote,
            created_at: old.created_at
        )
        cards[idx] = updated
        return updated

    func revokeCard(cardId: String) {
        cards.removeAll { $0.id == cardId }
    }

    func sendToTimeout(pupilId: Int, classId: Int, kind: String, taskAssignment: String, tagId: String? = nil) {
        nextIdCounter += 1
        let seed = pupilSeeds.first(where: { $0.id == pupilId })
        let cls = classes.first(where: { $0.id == classId })
        let resolvedTag = tagId.flatMap { id in behaviorTags.first(where: { $0.id == id }) }
        let cleanTask = taskAssignment.trimmingCharacters(in: .whitespacesAndNewlines)
        let storedTask = cleanTask.isEmpty ? (resolvedTag?.label ?? (kind == "cooldown" ? "Cool-Down" : "")) : cleanTask
        timeouts.insert(
            TimeoutIncident(
                id: "demo-to-\(nextIdCounter)",
                pupil_id: pupilId,
                class_id: classId,
                sent_by_teacher_id: 1,
                sent_at: isoString(Date()),
                recorded_at: nil,
                retroactive: false,
                task_assignment: storedTask,
                tag_id: resolvedTag?.id,
                tag_label: resolvedTag?.label,
                kind: kind,
                status: "active",
                arrived_at: nil,
                checked_in_by: nil,
                checked_in_by_short: nil,
                pupil_name: seed?.fullName ?? "Schüler*in",
                class_name: cls?.name ?? "3a",
                sent_by_short: "MES",
                sent_by_name: "Demo Lehrperson",
                resolved_at: nil,
                resolution_note: nil
            ),
            at: 0
        )
    }

    func deleteTimeout(id: String) {
        timeouts.removeAll { $0.id == id }
    }

    func resolveTimeout(id: String, resolutionNote: String?) {
        guard let idx = timeouts.firstIndex(where: { $0.id == id }) else { return }
        let old = timeouts[idx]
        timeouts[idx] = TimeoutIncident(
            id: old.id,
            pupil_id: old.pupil_id,
            class_id: old.class_id,
            sent_by_teacher_id: old.sent_by_teacher_id,
            sent_at: old.sent_at,
            recorded_at: old.recorded_at,
            retroactive: old.retroactive,
            task_assignment: old.task_assignment,
            tag_id: old.tag_id,
            tag_label: old.tag_label,
            kind: old.kind,
            status: "resolved",
            arrived_at: old.arrived_at,
            checked_in_by: old.checked_in_by,
            checked_in_by_short: old.checked_in_by_short,
            pupil_name: old.pupil_name,
            class_name: old.class_name,
            sent_by_short: old.sent_by_short,
            sent_by_name: old.sent_by_name,
            resolved_at: isoString(Date()),
            resolution_note: resolutionNote
        )
    }

    func checkInTimeout(id: String) {
        guard let idx = timeouts.firstIndex(where: { $0.id == id }) else { return }
        let old = timeouts[idx]
        timeouts[idx] = TimeoutIncident(
            id: old.id,
            pupil_id: old.pupil_id,
            class_id: old.class_id,
            sent_by_teacher_id: old.sent_by_teacher_id,
            sent_at: old.sent_at,
            recorded_at: old.recorded_at,
            retroactive: old.retroactive,
            task_assignment: old.task_assignment,
            kind: old.kind,
            status: old.status,
            arrived_at: isoString(Date()),
            checked_in_by: 1,
            checked_in_by_short: "MES",
            pupil_name: old.pupil_name,
            class_name: old.class_name,
            sent_by_short: old.sent_by_short,
            sent_by_name: old.sent_by_name,
            resolved_at: old.resolved_at,
            resolution_note: old.resolution_note
        )
    }

    func markTimeoutNoShow(id: String, resolutionNote: String?) {
        guard let idx = timeouts.firstIndex(where: { $0.id == id }) else { return }
        let old = timeouts[idx]
        timeouts[idx] = TimeoutIncident(
            id: old.id,
            pupil_id: old.pupil_id,
            class_id: old.class_id,
            sent_by_teacher_id: old.sent_by_teacher_id,
            sent_at: old.sent_at,
            recorded_at: old.recorded_at,
            retroactive: old.retroactive,
            task_assignment: old.task_assignment,
            kind: old.kind,
            status: "no_show",
            arrived_at: old.arrived_at,
            checked_in_by: old.checked_in_by,
            checked_in_by_short: old.checked_in_by_short,
            pupil_name: old.pupil_name,
            class_name: old.class_name,
            sent_by_short: old.sent_by_short,
            sent_by_name: old.sent_by_name,
            resolved_at: isoString(Date()),
            resolution_note: resolutionNote ?? "Nicht in der Lernwerkstatt erschienen"
        )
    }

    func saveEvaluation(pupilId: Int, classId: Int, subjectCode: String, rank: String, submit: Bool) {
        if let idx = evaluations.firstIndex(where: {
            $0.pupilId == pupilId && $0.subjectCode.caseInsensitiveCompare(subjectCode) == .orderedSame
        }) {
            let old = evaluations[idx]
            evaluations[idx] = Evaluation(
                id: old.id,
                roundId: old.roundId,
                pupilId: pupilId,
                classId: classId,
                subjectCode: old.subjectCode,
                teacherId: 1,
                proposedStatus: rank,
                nextStep: old.nextStep,
                comment: old.comment,
                isSubmitted: submit ? true : old.isSubmitted,
                items: old.items
            )
        } else {
            nextIdCounter += 1
            evaluations.append(
                Evaluation(
                    id: "demo-e-\(nextIdCounter)",
                    roundId: "demo-r1",
                    pupilId: pupilId,
                    classId: classId,
                    subjectCode: subjectCode,
                    teacherId: 1,
                    proposedStatus: rank,
                    nextStep: nil,
                    comment: nil,
                    isSubmitted: submit,
                    items: []
                )
            )
        }
    }

    func reopenEvaluation(pupilId: Int, subjectCode: String) {
        guard let idx = evaluations.firstIndex(where: {
            $0.pupilId == pupilId && $0.subjectCode.caseInsensitiveCompare(subjectCode) == .orderedSame
        }) else { return }
        let old = evaluations[idx]
        evaluations[idx] = Evaluation(
            id: old.id,
            roundId: old.roundId,
            pupilId: old.pupilId,
            classId: old.classId,
            subjectCode: old.subjectCode,
            teacherId: old.teacherId,
            proposedStatus: old.proposedStatus,
            nextStep: old.nextStep,
            comment: old.comment,
            isSubmitted: false,
            items: old.items
        )
    }
    // MARK: - Timeout Escalations

    func getTimeoutEscalations() -> TimeoutEscalationsResponse {
        let pending = escalations.filter { $0.resolvedStatus != .completed }
        let handled = escalations.filter { $0.resolvedStatus == .completed }
        return TimeoutEscalationsResponse(
            pendingEscalations: pending,
            handledEscalations: handled,
            totalPendingCount: pending.count
        )
    }

    func updateTimeoutEscalation(_ payload: UpdateTimeoutEscalationRequest) throws -> EscalationMutationResponse {
        guard let idx = escalations.firstIndex(where: {
            $0.pupilId == payload.pupilId && $0.milestoneCount == payload.milestoneCount
        }) else {
            throw APIError.serverError(status: 404, message: "Eskalation nicht gefunden.", code: nil)
        }

        let existing = escalations[idx]
        let now = isoString(Date())
        let prevStatus = existing.resolvedStatus

        let nextChannel: String? = payload.includeContactChannel
            ? payload.contactChannel?.rawValue
            : existing.contactChannel

        let nextScheduledFor: String? = payload.includeScheduledFor
            ? {
                let t = payload.scheduledFor?.trimmingCharacters(in: .whitespacesAndNewlines)
                return (t?.isEmpty == false) ? t : nil
            }()
            : existing.scheduledFor

        var nextAttempts = existing.resolvedAttempts
        if let explicitAttempts = payload.contactAttempts {
            nextAttempts = min(100, max(0, explicitAttempts))
        } else if payload.logContactAttempt == true {
            nextAttempts += 1
        } else if payload.includeContactChannel, nextChannel != nil, nextAttempts == 0 {
            nextAttempts = 1
        }

        let nextParentContactedAt: String?
        if payload.includeParentContactedAt {
            let t = payload.parentContactedAt?.trimmingCharacters(in: .whitespacesAndNewlines)
            nextParentContactedAt = (t?.isEmpty == false) ? t : nil
        } else if payload.logContactAttempt == true || (payload.includeContactChannel && nextChannel != nil && existing.parentContactedAt == nil) {
            nextParentContactedAt = now
        } else {
            nextParentContactedAt = existing.parentContactedAt
        }

        let nextNotes: String? = payload.includeNotes
            ? {
                let t = payload.notes?.trimmingCharacters(in: .whitespacesAndNewlines)
                guard let t, !t.isEmpty else { return nil }
                return String(t.prefix(EscalationLimits.maxNotesLength))
            }()
            : existing.notes

        let nextStatus: EscalationStatus
        if let requested = payload.status {
            nextStatus = requested
        } else if prevStatus == .completed {
            nextStatus = .completed
        } else if nextScheduledFor != nil {
            nextStatus = .scheduled
        } else if nextChannel != nil || nextParentContactedAt != nil || nextAttempts > 0 || nextNotes != nil {
            nextStatus = .contactPending
        } else {
            nextStatus = .open
        }

        let reopening = prevStatus == .completed && nextStatus != .completed
        let nextCompletedAt: String? = (nextStatus == .completed) ? (existing.completedAt ?? now) : nil
        let nextReopenedAt: String? = reopening ? now : existing.reopenedAt
        let nextReopenedByShort: String? = reopening ? demoUser.shortBadge : existing.reopenedByShort
        let nextReopenReason: String?
        if reopening || payload.includeReopenReason {
            let t = payload.reopenReason?.trimmingCharacters(in: .whitespacesAndNewlines)
            nextReopenReason = (t?.isEmpty == false) ? String(t!.prefix(EscalationLimits.maxReopenReasonLength)) : nil
        } else {
            nextReopenReason = existing.reopenReason
        }

        escalations[idx] = TimeoutEscalationItem(
            id: existing.id ?? "demo-esc-\(existing.pupilId)-\(existing.milestoneCount)",
            pupilId: existing.pupilId,
            pupilName: existing.pupilName,
            classId: existing.classId,
            className: existing.className,
            milestoneCount: existing.milestoneCount,
            totalTimeouts: existing.totalTimeouts,
            status: nextStatus.rawValue,
            handledAt: now,
            handledByShort: demoUser.shortBadge,
            handledByName: demoUser.displayName,
            notes: nextNotes,
            parentContactedAt: nextParentContactedAt,
            contactChannel: nextChannel,
            contactAttempts: nextAttempts,
            scheduledFor: nextScheduledFor,
            completedAt: nextCompletedAt,
            reopenedAt: nextReopenedAt,
            reopenedBy: existing.reopenedBy,
            reopenedByShort: nextReopenedByShort,
            reopenReason: nextReopenReason,
            updatedAt: now,
            timeoutsHistory: existing.timeoutsHistory
        )

        return EscalationMutationResponse(success: true)
    }

    func acknowledgeTimeoutEscalation(_ payload: AcknowledgeTimeoutEscalationRequest) throws -> EscalationMutationResponse {
        let trimmedNotes = payload.notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        let notes = (trimmedNotes?.isEmpty == false)
            ? String(trimmedNotes!.prefix(EscalationLimits.maxNotesLength))
            : "Eltern verständigt & Nachholtermin am Nachmittag vereinbart"
        return try updateTimeoutEscalation(
            UpdateTimeoutEscalationRequest(
                pupilId: payload.pupilId,
                milestoneCount: payload.milestoneCount,
                status: .completed,
                contactChannel: payload.contactChannel,
                includeContactChannel: payload.contactChannel != nil,
                parentContactedAt: payload.parentContactedAt ?? isoString(Date()),
                includeParentContactedAt: true,
                scheduledFor: payload.scheduledFor,
                includeScheduledFor: payload.scheduledFor != nil,
                notes: notes,
                includeNotes: true
            )
        )
    }

    // MARK: - Helpers

    private func buildPupilWithData(_ seed: DemoPupilSeed) -> PupilWithData {
        let pCards = cards.filter { $0.pupil_id == seed.id }
        let g = pCards.filter { $0.card_type == "green" }.count
        let y = pCards.filter { $0.card_type == "yellow" }.count
        let r = pCards.filter { $0.card_type == "red" }.count
        let demotions = r + (y / 3)
        let pEvals = evaluations.filter { $0.pupilId == seed.id }

        return PupilWithData(
            id: seed.id,
            classId: seed.classId,
            fullName: seed.fullName,
            isArchived: false,
            evaluations: pEvals,
            cards: nil,
            greenCardCount: g,
            yellowCardCount: y,
            redCardCount: r,
            rankDemotionSteps: demotions,
            finalRank: seed.baseRank
        )
    }

    private func computeStage(green: Int, yellow: Int, red: Int, timeout: Int) -> PupilStageCalculation {
        let consequence = min(4, red + timeout + (yellow >= 3 ? 1 : 0))
        let positive = green >= 3 ? 1 : 0
        let level = consequence > 0 ? consequence : positive
        let title = level > 0 && consequence > 0 ? "Stufe \(level) (Rückmeldung)" : (positive > 0 ? "Auszeichnung" : "Regelkonform")
        let grade = level >= 3 ? "Wenig zufriedenstellend" : (level >= 1 ? "Zufriedenstellend" : "Sehr zufriedenstellend")
        return PupilStageCalculation(
            currentStage: level,
            positiveStage: positive,
            consequenceStage: consequence,
            stageInfo: BehaviorStageInfo(
                level: level,
                title: title,
                type: consequence > 0 ? "consequence" : "positive",
                description: "Demo-Verhaltensstufe für die Überprüfung im Schulalltag.",
                thresholdLabel: "Demo",
                defaultGrade: grade
            ),
            behaviorGrade: grade,
            stats: BehaviorStageStats(
                greenCount: green,
                yellowCount: yellow,
                redCount: red,
                timeoutCount: timeout
            )
        )
    }

    private func isInDateRange(_ isoTimestamp: String, startDate: String?, endDate: String?) -> Bool {
        let dayKey = String(isoTimestamp.prefix(10))
        if let start = startDate, !start.isEmpty, dayKey < start {
            return false
        }
        if let end = endDate, !end.isEmpty, dayKey > end {
            return false
        }
        return true
    }

    private func isoString(_ date: Date) -> String {
        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fmt.string(from: date)
    }
}
