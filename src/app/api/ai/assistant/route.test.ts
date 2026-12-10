import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  config: null as Record<string, unknown> | null,
  replyText: 'Your last broadcast reached 95 contacts.',
}));

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'agent',
    supabase: {},
  }),
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}));

vi.mock('@/lib/ai/config', () => ({
  loadAiConfig: async () => h.config,
}));

vi.mock('@/lib/ai/assistant-context', () => ({
  buildCrmAssistantSnapshot: async () => ({
    totalContacts: 10,
    tags: [],
    recentBroadcasts: [],
    templates: [],
    matchingContacts: [],
    openDealsSummary: { count: 0, totalValue: 0 },
  }),
  formatCrmSnapshotForPrompt: () => 'Total contacts: 10',
}));

vi.mock('@/lib/ai/generate', () => ({
  generateReply: async () => ({ text: h.replyText, handoff: false, usage: null }),
}));

import { POST } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/assistant', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>;
}

beforeEach(() => {
  __resetRateLimitForTests();
  h.config = { provider: 'openai', model: 'gpt-5.4-mini', apiKey: 'sk-1' };
});

describe('POST /api/ai/assistant', () => {
  it('validates messages and missing AI config', async () => {
    expect((await post({})).status).toBe(400);
    h.config = null;
    const missing = await post({ messages: [{ role: 'user', content: 'hi' }] });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('ai_not_configured');
  });

  it('returns reply and snapshot summary', async () => {
    const res = await post({
      messages: [{ role: 'user', content: 'How did my last broadcast do?' }],
    });
    expect(res.status).toBe(200);
    expect(res.body.reply).toBe(h.replyText);
    expect(res.body.snapshot).toEqual({
      totalContacts: 10,
      recentBroadcasts: 0,
      templates: 0,
    });
  });
});
