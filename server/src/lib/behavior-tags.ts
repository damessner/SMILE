import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { behaviorTags } from '../db/schema.js';
import { parseUuidParam } from './guards.js';

export const BEHAVIOR_TAG_TARGET_TYPES = [
  'green',
  'yellow',
  'red',
  'timeout',
  'cooldown',
  'stage_action',
] as const;

export type BehaviorTagTargetType = (typeof BEHAVIOR_TAG_TARGET_TYPES)[number];

export interface ResolvedBehaviorTag {
  id: string;
  targetType: BehaviorTagTargetType;
  label: string;
  isActive: boolean;
  sortOrder: number;
}

export type BehaviorTagValidationResult =
  | { ok: true; tag: ResolvedBehaviorTag }
  | { ok: false; error: string };

/**
 * Validates that a supplied `tagId` references an existing, active behavior tag
 * matching the expected action target type.
 */
export async function validateBehaviorTag(
  tagId: string,
  expectedTargetType: BehaviorTagTargetType,
  options?: { allowInactiveId?: string | null },
): Promise<BehaviorTagValidationResult> {
  const cleanId = tagId.trim();
  if (!parseUuidParam(cleanId)) {
    return { ok: false, error: 'Ungültige Verhaltens-Tag-ID.' };
  }

  const [tag] = await db
    .select({
      id: behaviorTags.id,
      targetType: behaviorTags.targetType,
      label: behaviorTags.label,
      isActive: behaviorTags.isActive,
      sortOrder: behaviorTags.sortOrder,
    })
    .from(behaviorTags)
    .where(eq(behaviorTags.id, cleanId))
    .limit(1);

  if (!tag) {
    return { ok: false, error: 'Das ausgewählte Verhaltens-Tag wurde nicht gefunden.' };
  }

  if (tag.targetType !== expectedTargetType) {
    return {
      ok: false,
      error: 'Das ausgewählte Verhaltens-Tag passt nicht zu dieser Aktion.',
    };
  }

  const keepExistingArchived =
    options?.allowInactiveId != null && options.allowInactiveId === tag.id;
  if (!tag.isActive && !keepExistingArchived) {
    return {
      ok: false,
      error: 'Das ausgewählte Verhaltens-Tag ist archiviert und kann nicht mehr verwendet werden.',
    };
  }

  return {
    ok: true,
    tag: {
      id: tag.id,
      targetType: tag.targetType as BehaviorTagTargetType,
      label: tag.label,
      isActive: tag.isActive,
      sortOrder: tag.sortOrder,
    },
  };
}

/**
 * Combines a preset behavior tag label and an optional free-text note into a
 * single readable string for WebUntis class-register mirroring and notifications.
 */
export function combineTagAndNote(
  tagLabel?: string | null,
  note?: string | null,
): string | null {
  const cleanTag = tagLabel?.trim() || '';
  const cleanNote = note?.trim() || '';
  if (cleanTag && cleanNote) {
    return `${cleanTag}: ${cleanNote}`;
  }
  if (cleanTag) return cleanTag;
  if (cleanNote) return cleanNote;
  return null;
}
