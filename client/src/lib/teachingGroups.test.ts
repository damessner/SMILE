import { describe, expect, it } from 'vitest';
import type { PupilWithData } from '../types';
import {
  getPupilGroupLabel,
  isSubjectSplit,
  matchesPupilSearch,
  resolveTeachingGroupScope,
} from './teachingGroups';

function makePupil(
  id: number,
  fullName: string,
  assignedTeachers?: Record<string, number[]>,
  assignedGroups?: Record<string, string>,
): PupilWithData {
  return {
    id,
    classId: 3,
    fullName,
    isArchived: false,
    evaluations: [],
    cards: [],
    greenCardCount: 0,
    yellowCardCount: 0,
    assignedTeachers,
    assignedGroups,
  };
}

describe('teachingGroups helpers', () => {
  const splitRoster: PupilWithData[] = [
    makePupil(1, 'Lena Gruber', { E: [10], M: [10, 20] }, { E: 'E-G1', M: 'M-All' }),
    makePupil(2, 'Jonas Hofer', { E: [10], M: [10, 20] }, { E: 'E-G1', M: 'M-All' }),
    makePupil(3, 'Lukas Moser', { E: [20], M: [10, 20] }, { E: 'E-G2', M: 'M-All' }),
    makePupil(4, 'Mia Leitner', { E: [20], M: [10, 20] }, { E: 'E-G2', M: 'M-All' }),
  ];

  it('detects split subjects only when at least one pupil has assignedTeachers for the subject', () => {
    expect(isSubjectSplit(splitRoster, 'E')).toBe(true);
    expect(isSubjectSplit(splitRoster, 'D')).toBe(false);
    expect(isSubjectSplit(splitRoster, undefined)).toBe(false);
    expect(isSubjectSplit(splitRoster, null)).toBe(false);
    expect(isSubjectSplit([makePupil(1, 'A', { E: [] })], 'E')).toBe(false);
  });

  it('scopes to my_group by default when teacher has a strict subset of pupils', () => {
    const scope = resolveTeachingGroupScope(splitRoster, 'E', 10, 'my_group');
    expect(scope.isSplit).toBe(true);
    expect(scope.canFilter).toBe(true);
    expect(scope.isGroupFilterActive).toBe(true);
    expect(scope.myGroupCount).toBe(2);
    expect(scope.totalCount).toBe(4);
    expect(scope.scopedPupils.map((p) => p.id)).toEqual([1, 2]);
  });

  it('returns full class when mode is all while keeping canFilter true', () => {
    const scope = resolveTeachingGroupScope(splitRoster, 'E', 10, 'all');
    expect(scope.isSplit).toBe(true);
    expect(scope.canFilter).toBe(true);
    expect(scope.isGroupFilterActive).toBe(false);
    expect(scope.myGroupCount).toBe(2);
    expect(scope.totalCount).toBe(4);
    expect(scope.scopedPupils.map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });

  it('falls back to full class when teacher is assigned zero pupils (e.g. substitute teacher)', () => {
    const scope = resolveTeachingGroupScope(splitRoster, 'E', 99, 'my_group');
    expect(scope.isSplit).toBe(true);
    expect(scope.canFilter).toBe(false);
    expect(scope.isGroupFilterActive).toBe(false);
    expect(scope.myGroupCount).toBe(0);
    expect(scope.scopedPupils.map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });

  it('falls back to full class when teacher is assigned all pupils in the class', () => {
    const scope = resolveTeachingGroupScope(splitRoster, 'M', 10, 'my_group');
    expect(scope.isSplit).toBe(true);
    expect(scope.canFilter).toBe(false);
    expect(scope.isGroupFilterActive).toBe(false);
    expect(scope.myGroupCount).toBe(4);
    expect(scope.scopedPupils.map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });

  it('falls back to full class when subject is not split or teacherId is missing', () => {
    const nonSplit = resolveTeachingGroupScope(splitRoster, 'D', 10, 'my_group');
    expect(nonSplit.isSplit).toBe(false);
    expect(nonSplit.canFilter).toBe(false);
    expect(nonSplit.scopedPupils).toHaveLength(4);

    const noTeacher = resolveTeachingGroupScope(splitRoster, 'E', undefined, 'my_group');
    expect(noTeacher.isSplit).toBe(true);
    expect(noTeacher.canFilter).toBe(false);
    expect(noTeacher.scopedPupils).toHaveLength(4);
  });

  it('extracts trimmed group labels and matches search by pupil name or group label', () => {
    const p = makePupil(1, 'Lena Gruber', { E: [10] }, { E: '  E-G1  ', D: '   ' });
    expect(getPupilGroupLabel(p, 'E')).toBe('E-G1');
    expect(getPupilGroupLabel(p, 'D')).toBeNull();
    expect(getPupilGroupLabel(p, 'M')).toBeNull();

    expect(matchesPupilSearch(p, '', 'E')).toBe(true);
    expect(matchesPupilSearch(p, 'lena', 'E')).toBe(true);
    expect(matchesPupilSearch(p, 'e-g1', 'E')).toBe(true);
    expect(matchesPupilSearch(p, 'E-G2', 'E')).toBe(false);
    expect(matchesPupilSearch(p, 'e-g1', 'M')).toBe(false);
  });
});
