import { eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { teachers, users } from '../../db/schema.js';

/**
 * Load the issuing user's opt-in preference (`webuntisAutoSyncCards`) and
 * teacher short name for attributing WebUntis class-register entries.
 * Fails closed (`autoSyncCards: false`) on minimal DB test mocks.
 */
export async function loadWebUntisActorSyncConfig(
  userId: string,
  teacherId: number,
): Promise<{ autoSyncCards: boolean; teacherShort: string | null }> {
  try {
    const [userRow] = await db
      .select({ webuntisAutoSyncCards: users.webuntisAutoSyncCards })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const autoSyncCards = Boolean(userRow?.webuntisAutoSyncCards);
    const [teacherRow] = await db
      .select({ shortName: teachers.shortName })
      .from(teachers)
      .where(eq(teachers.id, teacherId))
      .limit(1);
    return {
      autoSyncCards,
      teacherShort: teacherRow?.shortName ?? null,
    };
  } catch {
    return { autoSyncCards: false, teacherShort: null };
  }
}
