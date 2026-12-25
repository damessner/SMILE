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

/**
 * Load WebUntis sync configuration for an entry attributed to `senderTeacherId`
 * (e.g. entered by the Lernwerkstatt supervisor on behalf of a classroom teacher).
 * Respects an explicit opt-out on the sending teacher's user account; otherwise
 * falls back to the logged-in operator's `webuntisAutoSyncCards` flag.
 */
export async function loadWebUntisSenderSyncConfig(
  senderTeacherId: number,
  fallbackUserId: string,
  fallbackActorTeacherId: number,
): Promise<{ teacherUserId: string; autoSyncCards: boolean; teacherShort: string | null }> {
  if (senderTeacherId === fallbackActorTeacherId) {
    const actor = await loadWebUntisActorSyncConfig(fallbackUserId, fallbackActorTeacherId);
    return {
      teacherUserId: fallbackUserId,
      autoSyncCards: actor.autoSyncCards,
      teacherShort: actor.teacherShort,
    };
  }

  try {
    const [teacherRow] = await db
      .select({ shortName: teachers.shortName })
      .from(teachers)
      .where(eq(teachers.id, senderTeacherId))
      .limit(1);
    const [senderUser] = await db
      .select({
        id: users.id,
        webuntisAutoSyncCards: users.webuntisAutoSyncCards,
      })
      .from(users)
      .where(eq(users.teacherId, senderTeacherId))
      .limit(1);

    let autoSyncCards = false;
    let teacherUserId = fallbackUserId;
    if (senderUser?.webuntisAutoSyncCards === true) {
      autoSyncCards = true;
      teacherUserId = senderUser.id;
    } else if (!senderUser || senderUser.webuntisAutoSyncCards == null) {
      const [fallbackRow] = await db
        .select({ webuntisAutoSyncCards: users.webuntisAutoSyncCards })
        .from(users)
        .where(eq(users.id, fallbackUserId))
        .limit(1);
      autoSyncCards = Boolean(fallbackRow?.webuntisAutoSyncCards);
    }

    return {
      teacherUserId,
      autoSyncCards,
      teacherShort: teacherRow?.shortName ?? null,
    };
  } catch {
    return { teacherUserId: fallbackUserId, autoSyncCards: false, teacherShort: null };
  }
}
