import { describe, expect, it } from 'vitest';
import {
  countRetargetSegments,
  filterRetargetRecipients,
  isRetargetSegment,
} from './broadcast-retarget';
import type { BroadcastRecipient } from '@/types';

function makeRecipient(
  status: BroadcastRecipient['status'],
  phone?: string,
  name?: string,
): Pick<BroadcastRecipient, 'status' | 'contact'> {
  return {
    status,
    contact: phone
      ? ({
          id: `c-${phone}`,
          user_id: 'u1',
          account_id: 'a1',
          phone,
          name,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        })
      : undefined,
  };
}

describe('broadcast retargeting', () => {
  const rows = [
    makeRecipient('read', '+15550001', 'Alice'),
    makeRecipient('delivered', '+15550002', 'Bob'),
    makeRecipient('sent', '+15550003', 'Carol'),
    makeRecipient('replied', '+15550004', 'Dan'),
    makeRecipient('failed', '+15550005', 'Eve'),
    makeRecipient('pending', '+15550006', 'Frank'),
    makeRecipient('read', '+15550001', 'Alice'), // duplicate phone
    makeRecipient('read', undefined, 'No Phone'),
  ];

  it('validates segment names', () => {
    expect(isRetargetSegment('read_no_reply')).toBe(true);
    expect(isRetargetSegment('not_read')).toBe(true);
    expect(isRetargetSegment('invalid')).toBe(false);
    expect(isRetargetSegment(null)).toBe(false);
  });

  it('counts deduplicated contacts with phones per segment', () => {
    expect(countRetargetSegments(rows)).toEqual({
      read_no_reply: 1,
      not_read: 2,
      replied: 1,
      delivered_or_read: 3,
      failed: 1,
    });
  });

  it('filters read_no_reply without duplicates or phoneless rows', () => {
    expect(filterRetargetRecipients(rows, 'read_no_reply')).toEqual([
      { phone: '+15550001', name: 'Alice' },
    ]);
  });

  it('filters not_read (sent + delivered)', () => {
    expect(filterRetargetRecipients(rows, 'not_read')).toEqual([
      { phone: '+15550002', name: 'Bob' },
      { phone: '+15550003', name: 'Carol' },
    ]);
  });

  it('filters delivered_or_read (delivered + read + replied)', () => {
    expect(filterRetargetRecipients(rows, 'delivered_or_read')).toEqual([
      { phone: '+15550001', name: 'Alice' },
      { phone: '+15550002', name: 'Bob' },
      { phone: '+15550004', name: 'Dan' },
    ]);
  });
});
