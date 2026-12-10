import { describe, expect, it } from 'vitest';
import {
  buildCrmAssistantSnapshot,
  formatCrmSnapshotForPrompt,
} from './assistant-context';
import type { SupabaseClient } from '@supabase/supabase-js';

function createMockSupabase() {
  return {
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
          if (table === 'contacts' && opts?.head) {
            return {
              eq: async () => ({ count: 42, error: null }),
            };
          }
          return chain;
        },
        eq: () => chain,
        or: () => chain,
        order: () => chain,
        limit: async () => {
          if (table === 'tags') return { data: [{ name: 'VIP' }, { name: 'Leads' }] };
          if (table === 'broadcasts') {
            return {
              data: [
                {
                  id: 'b1',
                  name: 'Spring Sale',
                  template_name: 'spring_promo',
                  status: 'sent',
                  total_recipients: 100,
                  sent_count: 98,
                  delivered_count: 95,
                  read_count: 72,
                  replied_count: 14,
                  failed_count: 2,
                  created_at: '2026-04-01T10:00:00Z',
                },
              ],
            };
          }
          if (table === 'message_templates') {
            return {
              data: [
                { name: 'spring_promo', category: 'Marketing', language: 'en_US', status: 'APPROVED' },
              ],
            };
          }
          if (table === 'deals') {
            return { data: [{ value: 500, status: 'open' }, { value: 300, status: 'open' }] };
          }
          if (table === 'contacts') {
            return {
              data: [{ name: 'Ananya', phone: '+919999000011', email: 'a@example.com', company: 'Glow' }],
            };
          }
          return { data: [] };
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

describe('assistant-context', () => {
  it('builds and formats a bounded CRM snapshot', async () => {
    const snap = await buildCrmAssistantSnapshot(
      createMockSupabase(),
      'acc-1',
      'How did Spring Sale perform for Ananya?',
    );
    expect(snap.totalContacts).toBe(42);
    expect(snap.openDealsSummary).toEqual({ count: 2, totalValue: 800 });
    expect(snap.recentBroadcasts).toHaveLength(1);

    const promptText = formatCrmSnapshotForPrompt(snap);
    expect(promptText).toContain('Total contacts: 42');
    expect(promptText).toContain('Spring Sale');
    expect(promptText).toContain('spring_promo [Marketing, en_US, status=APPROVED]');
    expect(promptText).toContain('Ananya (+919999000011)');
  });
});
