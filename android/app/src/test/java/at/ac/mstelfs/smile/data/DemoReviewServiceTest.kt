package at.ac.mstelfs.smile.data

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.format.DateTimeFormatter

class DemoReviewServiceTest {

    @Test
    fun getBehaviorTagsProvidesActiveTagsForAllFiveTargetTypes() {
        val service = DemoReviewService()
        val tags = service.getBehaviorTags()

        val targetTypes = setOf("green", "yellow", "red", "timeout", "cooldown")
        for (type in targetTypes) {
            val matching = tags.filter { it.targetType == type && it.isActive }
            assertTrue("Expected at least one active tag for $type", matching.isNotEmpty())
        }
    }

    @Test
    fun issueCardPersistsResolvedTagIdAndLabel() {
        val service = DemoReviewService()
        val tag = service.getBehaviorTags().first { it.targetType == "green" }

        service.issueCard(
            pupilId = 103,
            classId = 1,
            cardType = "green",
            note = "Sehr gut mitgearbeitet",
            tagId = tag.id,
        )

        val newest = service.getClassCards(1).first()
        assertEquals(103, newest.pupilId)
        assertEquals("green", newest.cardType)
        assertEquals(tag.id, newest.tagId)
        assertEquals(tag.label, newest.tagLabel)
        assertEquals("Sehr gut mitgearbeitet", newest.note)
    }

    @Test
    fun sendToTimeoutAllowsTagWithoutNoteAndFallsBackTaskToTagLabel() {
        val service = DemoReviewService()
        val tag = service.getBehaviorTags().first { it.targetType == "timeout" }

        service.sendToTimeout(
            pupilId = 102,
            classId = 1,
            kind = "timeout",
            taskAssignment = "   ",
            tagId = tag.id,
        )

        val newest = service.getClassTimeouts(1).first()
        assertEquals(102, newest.pupilId)
        assertEquals(tag.id, newest.tagId)
        assertEquals(tag.label, newest.tagLabel)
        assertEquals(tag.label, newest.taskAssignment)
    }

    @Test
    fun issueBulkCardsAndRevokeBulkCardsManageBatchAtomically() {
        val service = DemoReviewService()
        val tag = service.getBehaviorTags().first { it.targetType == "yellow" }
        val initialCount = service.getClassCards(1).size

        val targets = listOf(
            BulkCardTarget(pupilId = 101, classId = 1),
            BulkCardTarget(pupilId = 102, classId = 1),
            BulkCardTarget(pupilId = 103, classId = 1),
        )

        val response = service.issueBulkCards(
            items = targets,
            cardType = "yellow",
            note = "Gemeinsame Rückmeldung",
            tagId = tag.id,
        )

        assertEquals(3, response.cards.size)
        assertTrue(response.cards.all { it.tagId == tag.id && it.tagLabel == tag.label })
        assertEquals(initialCount + 3, service.getClassCards(1).size)

        val createdIds = response.cards.map { it.id }
        service.revokeBulkCards(createdIds)

        val remainingIds = service.getClassCards(1).map { it.id }.toSet()
        assertEquals(initialCount, remainingIds.size)
        for (id in createdIds) {
            assertFalse("Card $id should have been revoked", id in remainingIds)
        }
    }

    @Test
    fun issueBulkCardsCapsBatchAtSixtyPupils() {
        val service = DemoReviewService()
        val targets = (1..75).map { BulkCardTarget(pupilId = it, classId = 1) }

        val response = service.issueBulkCards(
            items = targets,
            cardType = "green",
            note = null,
            tagId = null,
        )

        assertEquals(60, response.cards.size)
        assertNotNull(response.cards.first().id)
        assertNull(response.cards.first().tagId)
    }

    @Test
    fun behaviorTagsReturnActiveTagsFilteredByTargetType() {
        val demo = DemoReviewService()
        val all = demo.getBehaviorTags()
        assertTrue(all.isNotEmpty())
        assertTrue(all.all { it.isActive })
        val green = demo.getBehaviorTags("green")
        assertTrue(green.isNotEmpty())
        assertTrue(green.all { it.targetType == "green" && it.isActive })
    }

    @Test
    fun getBehaviorTagsWithoutArgumentsExcludesInactiveTags() {
        val demo = DemoReviewService(
            behaviorTags = listOf(
                BehaviorTag(id = "tag-active", targetType = "green", label = "Aktiv", isActive = true, sortOrder = 1),
                BehaviorTag(id = "tag-inactive", targetType = "green", label = "Inaktiv", isActive = false, sortOrder = 2),
            ),
        )

        val tags = demo.getBehaviorTags()
        assertEquals(listOf("tag-active"), tags.map { it.id })
        assertTrue(tags.all { it.isActive })
    }

    @Test
    fun bulkCardsIssueGreenAndYellowAndRejectRed() {
        val demo = DemoReviewService()
        val initialCount = demo.getClassCards(1).size
        val targets = listOf(BulkCardTarget(101, 1), BulkCardTarget(102, 1))
        val res = demo.issueBulkCards(targets, "green", "Gute Mitarbeit")
        assertEquals(2, res.cards.size)
        assertEquals(initialCount + 2, demo.getClassCards(1).size)

        var threw = false
        try {
            demo.issueBulkCards(targets, "red", "Not allowed")
        } catch (_: IllegalArgumentException) {
            threw = true
        }
        assertTrue("Bulk red card issuance must be rejected", threw)
    }

    @Test
    fun updateCardNoteAndTagUpdatesExistingCard() {
        val demo = DemoReviewService()
        val card = demo.getClassCards(1).first()
        val yellowLabel = demo.getBehaviorTags("yellow").first()
        demo.updateCardNote(card.id, "Korrigierte Notiz", yellowLabel.id, includeTagId = true)
        val updated = demo.getClassCards(1).first { it.id == card.id }
        assertEquals("Korrigierte Notiz", updated.note)
        assertEquals(yellowLabel.id, updated.tagId)
        assertEquals(yellowLabel.label, updated.tagLabel)

        demo.updateCardNote(card.id, "", null, includeTagId = true)
        val cleared = demo.getClassCards(1).first { it.id == card.id }
        assertNull(cleared.note)
        assertNull(cleared.tagId)
        assertNull(cleared.tagLabel)
    }

    @Test
    fun deleteTimeoutRemovesEntry() {
        val demo = DemoReviewService()
        val before = demo.getClassTimeouts(1)
        assertTrue(before.isNotEmpty())
        val targetId = before.first().id
        demo.deleteTimeout(targetId)
        assertTrue(demo.getClassTimeouts(1).none { it.id == targetId })
    }

    @Test
    fun statisticsRespectsDateRangeAndClearingRestoresTotals() {
        val demo = DemoReviewService()
        val full = demo.getStatistics("all")
        val fullTotal = full.cardsSummary?.totals?.total ?: 0
        assertTrue(fullTotal > 0)

        // Future date range excludes all seeded entries
        val future = LocalDate.now().plusYears(5).format(DateTimeFormatter.ISO_LOCAL_DATE)
        val emptyStats = demo.getStatistics("all", startDate = future, endDate = future)
        assertNotNull(emptyStats.cardsSummary)
        assertEquals(0, emptyStats.cardsSummary!!.totals.total)

        // Clearing range restores full totals
        val restored = demo.getStatistics("all", startDate = null, endDate = null)
        assertEquals(fullTotal, restored.cardsSummary?.totals?.total)
    }

    @Test
    fun timeoutEscalationsFixturesSupportFullLifecycleAndAcknowledge() {
        val demo = DemoReviewService()
        val initial = demo.getTimeoutEscalations()

        assertEquals(2, initial.totalPendingCount)
        assertEquals(2, initial.pendingEscalations.size)
        assertEquals(1, initial.handledEscalations.size)
        assertTrue(initial.pendingEscalations.all { it.timeoutsHistory.isNotEmpty() })

        val openItem = initial.pendingEscalations.first { it.resolvedStatus == EscalationStatus.Open }
        demo.acknowledgeTimeoutEscalation(
            AcknowledgeTimeoutEscalationRequest(
                pupilId = openItem.pupilId,
                milestoneCount = openItem.milestoneCount,
                notes = "Direkt bestätigt",
                contactChannel = EscalationContactChannel.Phone,
            )
        )

        val afterAck = demo.getTimeoutEscalations()
        assertEquals(1, afterAck.totalPendingCount)
        assertEquals(2, afterAck.handledEscalations.size)
        val completed = afterAck.handledEscalations.first { it.stableKey == openItem.stableKey }
        assertEquals(EscalationStatus.Completed, completed.resolvedStatus)
        assertEquals("Direkt bestätigt", completed.notes)
    }

    @Test
    fun userDecodesWebUntisAutoSyncCardsAndBuildsPutRequest() {
        val json = Json { ignoreUnknownKeys = true }
        val userNull = json.decodeFromString<User>(
            """{"id":"u1","username":"hub","role":"teacher","webuntisAutoSyncCards":null}""",
        )
        assertNull(userNull.webuntisAutoSyncCards)

        val userTrue = json.decodeFromString<User>(
            """{"id":"u1","username":"hub","role":"teacher","webuntisAutoSyncCards":true}""",
        )
        assertEquals(true, userTrue.webuntisAutoSyncCards)

        val response = json.decodeFromString<WebUntisAutoSyncResponse>(
            """{"success":true,"webuntisAutoSyncCards":false}""",
        )
        assertTrue(response.success)
        assertFalse(response.webuntisAutoSyncCards)

        val req = ApiClient.buildHttpRequest(
            baseUrl = "https://smile.schule.at",
            path = "/webuntis/auto-sync-cards",
            method = "PUT",
            bodyJson = """{"enabled":true}""",
        )
        assertEquals("PUT", req.method)
        assertEquals("https://smile.schule.at/api/webuntis/auto-sync-cards", req.url.toString())
    }
}
