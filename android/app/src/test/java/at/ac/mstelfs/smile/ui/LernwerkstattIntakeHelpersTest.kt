package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.APIErrorPayload
import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.ClassPupilsResponse
import at.ac.mstelfs.smile.data.PupilDayTimeoutsResponse
import at.ac.mstelfs.smile.data.SameDayTimeoutIncident
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.StatisticsResponse
import at.ac.mstelfs.smile.data.TeacherInfo
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimeoutIntakeContext
import at.ac.mstelfs.smile.data.TimeoutIntakeLesson
import at.ac.mstelfs.smile.data.TimeoutIntakePupil
import at.ac.mstelfs.smile.data.TimeoutIntakeTeacher
import at.ac.mstelfs.smile.data.TimetableLesson
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.User
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class LernwerkstattIntakeHelpersTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun decodesApiErrorPayloadWithExistingIncidentsAndPreservesInServerError() {
        val raw = """
            {
              "error": "Für diesen Tag ist für diese*n Schüler*in bereits ein Time-Out gemeldet.",
              "code": "TIMEOUT_SAME_DAY_EXISTS",
              "existingIncidents": [
                {
                  "id": "inc-1",
                  "pupilId": 101,
                  "classId": 3,
                  "status": "active",
                  "sentAt": "2026-11-10T07:50:00.000Z",
                  "retroactive": false,
                  "taskAssignment": "Arbeitsblatt S. 14",
                  "sentByTeacherId": 5,
                  "sentByTeacherShort": "MUE",
                  "sentByTeacherName": "Mag. Müller"
                }
              ]
            }
        """.trimIndent()

        val payload = json.decodeFromString<APIErrorPayload>(raw)
        assertEquals("TIMEOUT_SAME_DAY_EXISTS", payload.code)
        assertEquals(1, payload.existingIncidents?.size)
        val first = payload.existingIncidents!!.first()
        assertEquals("inc-1", first.id)
        assertEquals("MUE", first.sentByTeacherShort)
        assertEquals("Arbeitsblatt S. 14", first.taskAssignment)

        val err = ApiException.ServerError(
            status = 409,
            message = payload.error ?: "",
            code = payload.code,
            existingIncidents = payload.existingIncidents.orEmpty(),
        )
        assertEquals(409, err.status)
        assertEquals("TIMEOUT_SAME_DAY_EXISTS", err.code)
        assertEquals(1, err.existingIncidents.size)
        assertEquals("inc-1", err.existingIncidents.first().id)
    }

    @Test
    fun formatSameDayIncidentsPromptMatchesWebGermanCopyAndTruncatesAboveThree() {
        val zone = ZoneId.of("Europe/Vienna")
        val incidents = listOf(
            SameDayTimeoutIncident(
                id = "1",
                pupilId = 10,
                classId = 1,
                status = "active",
                sentAt = "2026-11-10T07:50:00.000Z", // 08:50 CET
                taskAssignment = "Arbeitsblatt S. 14",
                sentByTeacherId = 5,
                sentByTeacherShort = "MUE",
                sentByTeacherName = "Mag. Müller",
            ),
            SameDayTimeoutIncident(
                id = "2",
                pupilId = 10,
                classId = 1,
                status = "resolved",
                sentAt = "2026-11-10T09:15:00.000Z", // 10:15 CET
                taskAssignment = null,
                sentByTeacherId = 6,
                sentByTeacherShort = null,
                sentByTeacherName = "Mag. Huber",
            ),
            SameDayTimeoutIncident(
                id = "3",
                pupilId = 10,
                classId = 1,
                status = "resolved",
                sentAt = "2026-11-10T10:30:00.000Z",
                taskAssignment = "Hefteintrag",
                sentByTeacherId = 7,
                sentByTeacherShort = null,
                sentByTeacherName = null,
            ),
            SameDayTimeoutIncident(
                id = "4",
                pupilId = 10,
                classId = 1,
                status = "resolved",
                sentAt = "2026-11-10T11:30:00.000Z",
                taskAssignment = "Zusatz",
                sentByTeacherId = 8,
                sentByTeacherShort = "KRA",
                sentByTeacherName = null,
            ),
        )

        val prompt = formatSameDayIncidentsPrompt("Lukas Gruber", "2026-11-10", incidents, zoneId = zone)
        assertEquals("Schüler*in für diesen Tag bereits gemeldet", prompt.title)
        assertTrue(prompt.summaryLine.contains("08:50 Uhr · MUE – „Arbeitsblatt S. 14“"))
        assertTrue(prompt.summaryLine.contains("10:15 Uhr · Mag. Huber"))
        assertTrue(prompt.summaryLine.contains("11:30 Uhr · Lehrkraft – „Hefteintrag“"))
        assertTrue(prompt.summaryLine.endsWith("(+1 weitere)"))
        assertTrue(prompt.message.contains("Lukas Gruber ist für den 10.11.2026 bereits für ein Time-Out gemeldet"))
        assertTrue(prompt.message.endsWith("Handelt es sich um denselben Vorfall?"))
    }

    @Test
    fun roleGatingAllowsLeadersSchoolWideAndActiveLwDutyOnlyWhenNotReadOnly() {
        val regularTeacher = User(
            id = "u1",
            username = "hub",
            role = "teacher",
            teacherId = 2,
            teacher = TeacherInfo(2, "HUB", "Mag. Huber"),
        )
        val leader = User(
            id = "u2",
            username = "slc",
            role = "teacher",
            teacherId = 1,
            teacher = TeacherInfo(1, "SLC", "Schulleitung"),
        )
        val schoolWide = regularTeacher.copy(schoolWideBehaviour = true)
        val viewAsLeader = leader.copy(viewAs = true)
        val pupilUser = User(id = "p1", username = "p1", role = "pupil")

        val lwDutyTimetable = TimetableResponse(
            isTeacher = true,
            dayOfWeek = 2,
            period = 3,
            isSchoolHours = true,
            currentLesson = TimetableLesson(
                id = 99,
                classId = 999,
                className = "LW",
                teacherId = 2,
                teacherShort = "HUB",
                subjectCode = "LW",
                subjectName = "Lernwerkstatt",
                dayOfWeek = 2,
                period = 3,
            ),
            weekLessonsCount = 20,
        )
        val regularTimetable = TimetableResponse(
            isTeacher = true,
            dayOfWeek = 2,
            period = 3,
            isSchoolHours = true,
            currentLesson = TimetableLesson(
                id = 10,
                classId = 1,
                className = "3a",
                teacherId = 2,
                teacherShort = "HUB",
                subjectCode = "M",
                subjectName = "Mathematik",
                dayOfWeek = 2,
                period = 3,
            ),
            weekLessonsCount = 20,
        )

        assertFalse(canOpenLernwerkstattIntake(regularTeacher, isReadOnly = false, timetable = regularTimetable))
        assertTrue(canOpenLernwerkstattIntake(regularTeacher, isReadOnly = false, timetable = lwDutyTimetable))
        assertFalse(canOpenLernwerkstattIntake(regularTeacher, isReadOnly = true, timetable = lwDutyTimetable))
        assertTrue(canOpenLernwerkstattIntake(leader, isReadOnly = false, timetable = null))
        assertFalse(canOpenLernwerkstattIntake(viewAsLeader, isReadOnly = false, timetable = null))
        assertTrue(canOpenLernwerkstattIntake(schoolWide, isReadOnly = false, timetable = null))
        assertFalse(canOpenLernwerkstattIntake(pupilUser, isReadOnly = false, timetable = lwDutyTimetable))
    }

    @Test
    fun suggestIntakeTeacherIdMatchesTimetableLessonAndFallsBackCleanly() {
        val context = TimeoutIntakeContext(
            date = "2026-11-10",
            dayOfWeek = 2,
            period = 3,
            isSchoolHours = true,
            canSelectSender = true,
            pupils = listOf(
                TimeoutIntakePupil(101, "Lukas Gruber", classId = 1, className = "3a"),
                TimeoutIntakePupil(102, "Mia Weber", classId = 2, className = "3b"),
            ),
            teachers = listOf(
                TimeoutIntakeTeacher(5, "MUE", "Mag. Müller"),
                TimeoutIntakeTeacher(6, "HUB", "Mag. Huber"),
            ),
            dayLessons = listOf(
                TimeoutIntakeLesson(classId = 1, period = 3, teacherId = 5, teacherShort = "MUE", subjectCode = "M", subjectName = "Mathematik", room = "R204"),
            ),
        )

        // Exact timetable match for class 1, period 3 -> teacher 5
        assertEquals(5, suggestIntakeTeacherId(context, context.pupils[0], period = 3, currentTeacherId = 6))
        // No lesson in period 4 -> falls back to currentTeacherId (6)
        assertEquals(6, suggestIntakeTeacherId(context, context.pupils[0], period = 4, currentTeacherId = 6))
        // No lesson and unknown currentTeacherId -> falls back to first teacher (5)
        assertEquals(5, suggestIntakeTeacherId(context, context.pupils[1], period = 3, currentTeacherId = 999))

        // Pupil filter matches name and class across multiple terms
        val filtered = filterIntakePupils(context.pupils, "lukas 3a")
        assertEquals(1, filtered.size)
        assertEquals(101, filtered.first().id)
    }

    @Test
    fun lernwerkstattViewModelLoadsIntakeContextAndDayIncidents() = runBlocking {
        val fakeContext = TimeoutIntakeContext(
            date = "2026-11-10",
            dayOfWeek = 2,
            period = 3,
            isSchoolHours = true,
            canSelectSender = true,
            pupils = listOf(TimeoutIntakePupil(101, "Lukas Gruber", 1, "3a")),
            teachers = listOf(TimeoutIntakeTeacher(5, "MUE", "Mag. Müller")),
        )
        val fakeDayIncident = SameDayTimeoutIncident(
            id = "inc-1",
            pupilId = 101,
            classId = 1,
            status = "active",
            sentAt = "2026-11-10T07:50:00.000Z",
            taskAssignment = "Arbeitsblatt",
            sentByTeacherId = 5,
            sentByTeacherShort = "MUE",
        )
        val api = object : SmileApi {
            override suspend fun getCurrentTimetable(day: Int?, period: Int?) = TimetableResponse(
                isTeacher = true,
                dayOfWeek = 2,
                period = 3,
                isSchoolHours = true,
                weekLessonsCount = 20,
            )
            override suspend fun getClasses(): List<SchoolClass> = emptyList()
            override suspend fun getClassPupils(classId: Int) = ClassPupilsResponse(emptyList())
            override suspend fun getBehaviorTags(targetType: String?): List<BehaviorTag> = listOf(
                BehaviorTag(id = "t1", label = "Unterricht gestört", targetType = "timeout", isActive = true),
            )
            override suspend fun getClassCards(classId: Int): List<ClassCardItem> = emptyList()
            override suspend fun getClassTimeouts(classId: Int): List<TimeoutIncident> = emptyList()
            override suspend fun getActiveTimeouts(): List<TimeoutIncident> = emptyList()
            override suspend fun getTimeoutHistory(): List<TimeoutIncident> = emptyList()
            override suspend fun getStatistics(classId: String) = StatisticsResponse(emptyList())
            override suspend fun getTimeoutIntakeContext() = fakeContext
            override suspend fun getPupilDayTimeouts(pupilId: Int, date: String?) =
                PupilDayTimeoutsResponse(date = date ?: "2026-11-10", pupilId = pupilId, incidents = listOf(fakeDayIncident))
        }

        val vm = LernwerkstattViewModel(api)
        vm.loadIntakeContext()
        assertNotNull(vm.uiState.value.intakeContext)
        assertNull(vm.uiState.value.intakeContextError)
        assertEquals(1, vm.uiState.value.intakeBehaviorTags.size)

        vm.checkPupilDayTimeouts(101, "2026-11-10")
        assertEquals(1, vm.uiState.value.sameDayIncidents.size)
        assertEquals("inc-1", vm.uiState.value.sameDayIncidents.first().id)

        vm.clearSameDayIncidents()
        assertTrue(vm.uiState.value.sameDayIncidents.isEmpty())
    }
}
