import type { BroadcastRecipient, RecipientStatus } from '@/types';

/**
 * Audience segments derived from a previous broadcast's delivery funnel.
 * Used to launch follow-up retargeting campaigns without touching the
 * original broadcast or requiring database schema changes.
 */
export const RETARGET_SEGMENTS = [
  'read_no_reply',
  'not_read',
  'replied',
  'delivered_or_read',
  'failed',
] as const;

export type RetargetSegment = (typeof RETARGET_SEGMENTS)[number];

export interface RetargetContact {
  phone: string;
  name?: string;
}

export function isRetargetSegment(value: string | null | undefined): value is RetargetSegment {
  return (
    typeof value === 'string' &&
    (RETARGET_SEGMENTS as readonly string[]).includes(value)
  );
}

export function matchesRetargetSegment(
  status: RecipientStatus,
  segment: RetargetSegment,
): boolean {
  switch (segment) {
    case 'read_no_reply':
      return status === 'read';
    case 'not_read':
      return status === 'sent' || status === 'delivered';
    case 'replied':
      return status === 'replied';
    case 'delivered_or_read':
      return status === 'delivered' || status === 'read' || status === 'replied';
    case 'failed':
      return status === 'failed';
  }
}

export function countRetargetSegments(
  recipients: ReadonlyArray<Pick<BroadcastRecipient, 'status' | 'contact'>>,
): Record<RetargetSegment, number> {
  const counts: Record<RetargetSegment, number> = {
    read_no_reply: 0,
    not_read: 0,
    replied: 0,
    delivered_or_read: 0,
    failed: 0,
  };

  const seenBySegment: Record<RetargetSegment, Set<string>> = {
    read_no_reply: new Set(),
    not_read: new Set(),
    replied: new Set(),
    delivered_or_read: new Set(),
    failed: new Set(),
  };

  for (const r of recipients) {
    const phone = r.contact?.phone?.trim();
    if (!phone) continue;
    for (const seg of RETARGET_SEGMENTS) {
      if (matchesRetargetSegment(r.status, seg) && !seenBySegment[seg].has(phone)) {
        seenBySegment[seg].add(phone);
        counts[seg] += 1;
      }
    }
  }

  return counts;
}

/**
 * Extract deduplicated contacts with non-empty phones matching `segment`.
 */
export function filterRetargetRecipients(
  recipients: ReadonlyArray<Pick<BroadcastRecipient, 'status' | 'contact'>>,
  segment: RetargetSegment,
): RetargetContact[] {
  const seen = new Set<string>();
  const out: RetargetContact[] = [];

  for (const r of recipients) {
    if (!matchesRetargetSegment(r.status, segment)) continue;
    const phone = r.contact?.phone?.trim();
    if (!phone || seen.has(phone)) continue;
    seen.add(phone);
    const name = r.contact?.name?.trim();
    out.push(name ? { phone, name } : { phone });
  }

  return out;
}
