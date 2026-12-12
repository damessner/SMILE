package at.ac.mstelfs.smile.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.format.DateTimeFormatter

class DemoReviewServiceTest {

    @Test
    fun behaviorTagsReturnActiveTagsFilteredByTargetType() {
        val demo = DemoReviewService()
        val all = demo.getBehaviorTags()
        assertTrue(all.isNotEmpty())
        val green = demo.getBehaviorTags("green")
        assertTrue(green.isNotEmpty())
        assertTrue(green.all { it.targetType == "green" && it.isActive })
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
        demo.updateCardNote(card.id, "Korrigierte Notiz", "demo-tag-g3", includeTagId = true)
        val updated = demo.getClassCards(1).first { it.id == card.id }
        assertEquals("Korrigierte Notiz", updated.note)
        assertEquals("demo-tag-g3", updated.tagId)
        assertEquals("Teamarbeit", updated.tagLabel)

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
}
