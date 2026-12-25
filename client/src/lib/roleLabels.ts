import type { User } from '../types';

export const ROLE_LABEL: Record<User['role'], string> = {
  admin: 'Administration',
  head_teacher: 'Klassenvorstand',
  teacher: 'Lehrkraft',
  pupil: 'Schüler/in',
};
