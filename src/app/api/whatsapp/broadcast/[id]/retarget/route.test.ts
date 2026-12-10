import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  broadcast: null as Record<string, unknown> | null,
  recipients: [] as unknown[],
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
    supabase: {
      from: (table: string) => {
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          maybeSingle: async () => ({
            data: table === 'broadcasts' ? h.broadcast : null,
            error: null,
          }),
          range: async (from: number, to: number) => ({
            data: table === 'broadcast_recipients' ? h.recipients.slice(from, to + 1) : [],
            error: null,
          }),
        };
        return chain;
      },
    },
  }),
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}));

import { GET } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

const VALID_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  __resetRateLimitForTests();
  h.broadcast = {
    id: VALID_ID,
    name: 'Spring Promo',
    template_name: 'spring_promo',
  };
  h.recipients = [
    { status: 'read', contact: { phone: '+15550001', name: 'Alice' } },
    { status: 'delivered', contact: { phone: '+15550002', name: 'Bob' } },
    { status: 'replied', contact: { phone: '+15550003', name: 'Carol' } },
  ];
});

describe('GET /api/whatsapp/broadcast/[id]/retarget', () => {
  it('rejects invalid broadcast id and invalid segment', async () => {
    const badId = (await GET(
      new Request('http://t/api/whatsapp/broadcast/bad/retarget?segment=read_no_reply'),
      { params: Promise.resolve({ id: 'bad' }) },
    )) as unknown as { status: number };
    expect(badId.status).toBe(400);

    const badSeg = (await GET(
      new Request(`http://t/api/whatsapp/broadcast/${VALID_ID}/retarget?segment=nope`),
      { params: Promise.resolve({ id: VALID_ID }) },
    )) as unknown as { status: number };
    expect(badSeg.status).toBe(400);
  });

  it('returns filtered contacts for the requested retarget segment', async () => {
    const res = (await GET(
      new Request(
        `http://t/api/whatsapp/broadcast/${VALID_ID}/retarget?segment=read_no_reply`,
      ),
      { params: Promise.resolve({ id: VALID_ID }) },
    )) as unknown as { status: number; body: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(res.body.segment).toBe('read_no_reply');
    expect(res.body.contacts).toEqual([{ phone: '+15550001', name: 'Alice' }]);
  });
});
