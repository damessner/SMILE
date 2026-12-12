package at.ac.mstelfs.smile.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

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
}
