import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AD_REFERRAL_TAG_NAME,
  extractAdReferral,
  recordAdReferral,
} from './ad-referral';
import { buildSystemPrompt } from '@/lib/ai/defaults';

describe('extractAdReferral', () => {
  it('normalizes valid Meta WhatsApp Status Ad referral payloads', () => {
    const parsed = extractAdReferral({
      source_type: 'ad',
      source_id: '23859123456',
      source_url: 'https://fb.me/ad123',
      headline: '  Admissions Open 2027-28 — Siliguri  ',
      body: 'Book a Campus Visit today',
      media_type: 'image',
      ctwa_clid: 'clid-xyz',
    });

    expect(parsed).toEqual({
      sourceType: 'ad',
      sourceId: '23859123456',
      sourceUrl: 'https://fb.me/ad123',
      headline: 'Admissions Open 2027-28 — Siliguri',
      body: 'Book a Campus Visit today',
      mediaType: 'image',
      ctwaClid: 'clid-xyz',
    });
  });

  it('returns null when referral is empty or invalid', () => {
    expect(extractAdReferral(null)).toBeNull();
    expect(extractAdReferral(undefined)).toBeNull();
    expect(extractAdReferral({})).toBeNull();
    expect(extractAdReferral({ source_type: 'ad' })).toBeNull();
  });
});

describe('recordAdReferral', () => {
  it('persists referral, updates conversation & contact, and attaches WhatsApp Ad tag', async () => {
    const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
    const upserts: Array<{ table: string; row: Record<string, unknown> }> = [];
    const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];

    const db = {
      from: (table: string) => {
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          maybeSingle: async () =>
            table === 'tags' ? { data: null, error: null } : { data: null, error: null },
          upsert: async (row: Record<string, unknown>) => {
            upserts.push({ table, row });
            return { error: null };
          },
          update: (patch: Record<string, unknown>) => {
            updates.push({ table, patch });
            return b;
          },
          insert: (row: Record<string, unknown>) => {
            inserts.push({ table, row });
            return {
              select: () => ({
                maybeSingle: async () => ({ data: { id: 'tag-ad-1' }, error: null }),
              }),
            };
          },
        };
        return b;
      },
    } as unknown as SupabaseClient;

    await recordAdReferral(db, {
      accountId: 'acct-1',
      contactId: 'contact-1',
      conversationId: 'conv-1',
      messageId: 'wamid.1',
      userId: 'owner-1',
      referral: {
        sourceType: 'ad',
        sourceId: 'ad-100',
        sourceUrl: null,
        headline: 'Admissions Open 2027-28',
        body: 'Siliguri Campus',
        mediaType: 'image',
        ctwaClid: 'clid-1',
      },
      receivedAt: '2026-12-23T08:00:00.000Z',
    });

    expect(upserts.some((u) => u.table === 'ad_referrals')).toBe(true);
    expect(updates.find((u) => u.table === 'conversations')?.patch).toMatchObject({
      ad_source_id: 'ad-100',
      ad_headline: 'Admissions Open 2027-28',
    });
    expect(updates.find((u) => u.table === 'contacts')?.patch).toMatchObject({
      lead_source: 'whatsapp_ad',
      ad_headline: 'Admissions Open 2027-28',
    });
    expect(inserts.find((i) => i.table === 'tags')?.row).toMatchObject({
      name: AD_REFERRAL_TAG_NAME,
    });
    expect(upserts.find((u) => u.table === 'contact_tags')?.row).toMatchObject({
      contact_id: 'contact-1',
      tag_id: 'tag-ad-1',
    });
  });

  it('never throws if a database call rejects', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const brokenDb = {
      from: () => {
        throw new Error('db offline');
      },
    } as unknown as SupabaseClient;

    await expect(
      recordAdReferral(brokenDb, {
        accountId: 'acct-1',
        contactId: 'c-1',
        conversationId: 'conv-1',
        messageId: 'm-1',
        userId: 'u-1',
        referral: {
          sourceType: 'ad',
          sourceId: 'ad-1',
          sourceUrl: null,
          headline: 'Test Ad',
          body: null,
          mediaType: null,
          ctwaClid: null,
        },
      }),
    ).resolves.toBeUndefined();
  });
});

describe('buildSystemPrompt ad attribution context', () => {
  it('includes Meta / WhatsApp Status Ad details when adReferral is provided', () => {
    const prompt = buildSystemPrompt({
      userPrompt: 'School CRM',
      mode: 'auto_reply',
      adReferral: {
        headline: 'Siliguri Admissions 2027-28',
        body: 'Book your campus tour',
        sourceId: 'ad-777',
      },
    });

    expect(prompt).toContain('WhatsApp Status Ad');
    expect(prompt).toContain('Siliguri Admissions 2027-28');
    expect(prompt).toContain('ad-777');
  });
});
