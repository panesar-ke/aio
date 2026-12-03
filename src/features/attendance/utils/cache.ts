import { revalidateTag } from 'next/cache';

import { getGlobalTag } from '@/lib/cache';

export type AttendanceCacheTag = 'attendance';

export const getAttendanceGlobalTag = () => getGlobalTag('attendance');

export const revalidateAttendanceTag = () => {
  revalidateTag(getAttendanceGlobalTag(), 'max');
};
