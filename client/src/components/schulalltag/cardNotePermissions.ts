import type { User } from '../../types';

/** Matches the server rule on PUT /api/cards/:id/note. */
export function canEditCardNote(
  card: { teacher_id?: number | null },
  user: User,
  isKv?: boolean,
): boolean {
  if (user.viewAs === true) return false;
  if (user.role === 'admin' || user.role === 'head_teacher' || isKv === true) {
    return true;
  }
  return user.teacherId != null && card.teacher_id != null && card.teacher_id === user.teacherId;
}
