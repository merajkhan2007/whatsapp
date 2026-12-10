import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  config: null as Record<string, unknown> | null,
  variations: [] as unknown[],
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

vi.mock('@/lib/ai/campaign-generator', () => ({
  generateCampaignVariations: async () => h.variations,
}));

import { POST } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/template-variations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>;
}

beforeEach(() => {
  __resetRateLimitForTests();
  h.config = { provider: 'openai', model: 'gpt-5.4-mini', apiKey: 'sk-1' };
  h.variations = [{ tone: 'Friendly', name: 'promo_1', body_text: 'Hi!' }];
});

describe('POST /api/ai/template-variations', () => {
  it('validates goal and missing AI config', async () => {
    const empty = await post({ goal: '  ' });
    expect(empty.status).toBe(400);

    h.config = null;
    const missing = await post({ goal: 'Promote summer sale' });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('ai_not_configured');
  });

  it('returns generated variations when configured', async () => {
    const res = await post({ goal: '15% off Glow Serum', category: 'Marketing' });
    expect(res.status).toBe(200);
    expect(res.body.variations).toEqual(h.variations);
  });
});
