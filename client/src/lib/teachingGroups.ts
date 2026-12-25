import type { PupilWithData } from '../types';

export type TeachingGroupFilterMode = 'my_group' | 'all';

export interface TeachingGroupScope {
  /** True when at least one pupil in the class has teacher assignments for the active subject. */
  isSplit: boolean;
  /** True when the subject is split and the current teacher is assigned a strict subset of pupils. */
  canFilter: boolean;
  /** True when filtering is available and the active toggle mode is `my_group`. */
  isGroupFilterActive: boolean;
  /** Number of pupils assigned to the current teacher for the active subject. */
  myGroupCount: number;
  /** Total number of pupils in the class. */
  totalCount: number;
  /** Pupils scoped to the active teaching group when active, otherwise the full class. */
  scopedPupils: PupilWithData[];
}

/**
 * Returns the trimmed teaching-group label for a pupil in the given subject,
 * or `null` when no group metadata exists.
 */
export function getPupilGroupLabel(
  pupil: Pick<PupilWithData, 'assignedGroups'>,
  subjectCode?: string | null,
): string | null {
  if (!subjectCode) return null;
  const raw = pupil.assignedGroups?.[subjectCode];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Detects whether the active subject is split into teaching groups for this class.
 */
export function isSubjectSplit(
  pupils: readonly Pick<PupilWithData, 'assignedTeachers'>[],
  subjectCode?: string | null,
): boolean {
  if (!subjectCode) return false;
  return pupils.some((pupil) => {
    const assigned = pupil.assignedTeachers?.[subjectCode];
    return Array.isArray(assigned) && assigned.length > 0;
  });
}

/**
 * Resolves teaching-group filtering state and the scoped pupil list for daily views.
 * Falls back to the full class when the subject is not split, the teacher has no
 * `teacherId`, or the teacher's assignment is not a strict subset (`0 < my < total`).
 */
export function resolveTeachingGroupScope(
  pupils: PupilWithData[],
  subjectCode: string | null | undefined,
  teacherId: number | null | undefined,
  mode: TeachingGroupFilterMode,
): TeachingGroupScope {
  const totalCount = pupils.length;
  const isSplit = isSubjectSplit(pupils, subjectCode);

  if (!isSplit || !subjectCode || teacherId == null) {
    return {
      isSplit,
      canFilter: false,
      isGroupFilterActive: false,
      myGroupCount: 0,
      totalCount,
      scopedPupils: pupils,
    };
  }

  const myGroupPupils = pupils.filter((pupil) => {
    const assigned = pupil.assignedTeachers?.[subjectCode];
    return Array.isArray(assigned) && assigned.includes(teacherId);
  });

  const myGroupCount = myGroupPupils.length;
  const canFilter = myGroupCount > 0 && myGroupCount < totalCount;
  const isGroupFilterActive = canFilter && mode === 'my_group';

  return {
    isSplit,
    canFilter,
    isGroupFilterActive,
    myGroupCount,
    totalCount,
    scopedPupils: isGroupFilterActive ? myGroupPupils : pupils,
  };
}

/**
 * Matches a pupil against a search query by full name or active subject group label.
 */
export function matchesPupilSearch(
  pupil: Pick<PupilWithData, 'fullName' | 'assignedGroups'>,
  query: string,
  subjectCode?: string | null,
): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  if (pupil.fullName.toLowerCase().includes(normalized)) return true;
  const groupLabel = getPupilGroupLabel(pupil, subjectCode);
  return Boolean(groupLabel && groupLabel.toLowerCase().includes(normalized));
}
