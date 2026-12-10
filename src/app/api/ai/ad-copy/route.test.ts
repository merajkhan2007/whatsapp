import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  config: null as Record<string, unknown> | null,
  ads: [] as unknown[],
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
  generateAdCopyVariations: async () => h.ads,
}));

import { POST } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/ad-copy', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>;
}

beforeEach(() => {
  __resetRateLimitForTests();
  h.config = { provider: 'openai', model: 'gpt-5.4-mini', apiKey: 'sk-1' };
  h.ads = [{ angle: 'Benefit-led', headline: 'Save 15%', primary_text: 'Tap below' }];
});

describe('POST /api/ai/ad-copy', () => {
  it('validates offer and AI config presence', async () => {
    expect((await post({ offer: '' })).status).toBe(400);
    h.config = null;
    const missing = await post({ offer: 'Free skincare consult' });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('ai_not_configured');
  });

  it('returns ad variations when configured', async () => {
    const res = await post({ offer: 'Free skincare consult' });
    expect(res.status).toBe(200);
    expect(res.body.ads).toEqual(h.ads);
  });
});
