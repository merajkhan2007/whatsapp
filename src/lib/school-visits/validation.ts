import type {
  SchoolVisitEnquirySource,
  SchoolVisitStats,
  SchoolVisitStatus,
} from '@/types';

export const ACTIVE_VISIT_STATUSES: readonly SchoolVisitStatus[] = [
  'pending_confirmation',
  'confirmed',
  'rescheduled',
];

export const ALL_VISIT_STATUSES: readonly SchoolVisitStatus[] = [
  'pending_confirmation',
  'confirmed',
  'rescheduled',
  'completed',
  'cancelled',
];

export const VALID_ENQUIRY_SOURCES: readonly SchoolVisitEnquirySource[] = [
  'whatsapp_ai',
  'whatsapp_inbox',
  'manual',
  'api',
];

export type VisitStaffAction =
  | 'confirm'
  | 'reschedule'
  | 'cancel'
  | 'complete'
  | 'assign'
  | 'update';

/**
 * Validates and normalizes a `YYYY-MM-DD` calendar date string.
 * Rejects impossible calendar dates such as `2026-02-30`.
 */
export function normalizeVisitDate(raw: string): string | null {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

/**
 * Normalizes a preferred time string (e.g. `"10:30 AM"`, `"14:00"`).
 */
export function normalizeVisitTime(raw: string): string | null {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.length > 40) return null;
  return trimmed;
}

export function formatVisitDateLabel(dateIso: string): string {
  const parsed = normalizeVisitDate(dateIso);
  if (!parsed) return dateIso;
  const [y, m, d] = parsed.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function computeVisitStats(
  rows: readonly { status: SchoolVisitStatus }[],
): SchoolVisitStats {
  const stats: SchoolVisitStats = {
    total: rows.length,
    pending_confirmation: 0,
    confirmed: 0,
    rescheduled: 0,
    completed: 0,
    cancelled: 0,
  };
  for (const row of rows) {
    if (row.status in stats) {
      stats[row.status] += 1;
    }
  }
  return stats;
}

export function isValidStatusTransition(
  from: SchoolVisitStatus,
  action: VisitStaffAction,
): boolean {
  switch (action) {
    case 'confirm':
      return from === 'pending_confirmation' || from === 'rescheduled';
    case 'reschedule':
      return from !== 'completed';
    case 'cancel':
      return from !== 'completed' && from !== 'cancelled';
    case 'complete':
      return from === 'confirmed' || from === 'rescheduled' || from === 'pending_confirmation';
    case 'assign':
    case 'update':
      return true;
    default:
      return false;
  }
}

export function buildParentNotificationMessage(args: {
  action: 'confirm' | 'reschedule' | 'cancel';
  parentName: string;
  childName: string;
  admissionClass: string;
  preferredDate: string;
  preferredTime: string;
  reason?: string | null;
  schoolName?: string | null;
}): string {
  const school = args.schoolName?.trim() || 'our school';
  const parent = args.parentName.trim() || 'Parent';
  const dateLabel = formatVisitDateLabel(args.preferredDate);
  const reasonLine = args.reason?.trim() ? ` Reason: ${args.reason.trim()}` : '';

  switch (args.action) {
    case 'confirm':
      return (
        `Dear ${parent}, your school visit at ${school} for ${args.childName} ` +
        `(${args.admissionClass}) is CONFIRMED for ${dateLabel} at ${args.preferredTime}. ` +
        `We look forward to welcoming you!`
      );
    case 'reschedule':
      return (
        `Dear ${parent}, your school visit at ${school} for ${args.childName} ` +
        `(${args.admissionClass}) has been RESCHEDULED to ${dateLabel} at ${args.preferredTime}.` +
        `${reasonLine} Please reply if you need any further changes.`
      );
    case 'cancel':
      return (
        `Dear ${parent}, your school visit at ${school} for ${args.childName} ` +
        `(${args.admissionClass}) scheduled for ${dateLabel} at ${args.preferredTime} has been CANCELLED.` +
        `${reasonLine} Please message us anytime if you would like to schedule another date.`
      );
  }
}
