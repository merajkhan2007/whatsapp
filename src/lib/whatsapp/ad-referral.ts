import type { SupabaseClient } from '@supabase/supabase-js';

export const AD_REFERRAL_TAG_NAME = 'WhatsApp Ad';
export const AD_REFERRAL_TAG_COLOR = '#8b5cf6';

export interface WhatsAppReferralPayload {
  source_url?: string;
  source_id?: string;
  source_type?: string;
  headline?: string;
  body?: string;
  media_type?: string;
  image_url?: string;
  video_url?: string;
  thumbnail_url?: string;
  ctwa_clid?: string;
}

export interface NormalizedAdReferral {
  sourceType: string | null;
  sourceId: string | null;
  sourceUrl: string | null;
  headline: string | null;
  body: string | null;
  mediaType: string | null;
  ctwaClid: string | null;
}

function cleanStr(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

/**
 * Parse Meta's `message.referral` payload emitted when a customer arrives
 * via an Ad in WhatsApp Status or Click-to-WhatsApp Ad. Returns null when
 * no usable ad attribution fields are present.
 */
export function extractAdReferral(raw: unknown): NormalizedAdReferral | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const sourceType = cleanStr(r.source_type, 40);
  const sourceId = cleanStr(r.source_id, 120);
  const sourceUrl = cleanStr(r.source_url, 500);
  const headline = cleanStr(r.headline, 200);
  const body = cleanStr(r.body, 500);
  const mediaType = cleanStr(r.media_type, 40);
  const ctwaClid = cleanStr(r.ctwa_clid, 255);

  if (!sourceId && !headline && !body && !sourceUrl && !ctwaClid) {
    return null;
  }

  return {
    sourceType: sourceType ?? 'ad',
    sourceId,
    sourceUrl,
    headline,
    body,
    mediaType,
    ctwaClid,
  };
}

export interface RecordAdReferralArgs {
  accountId: string;
  contactId: string;
  conversationId: string;
  messageId: string;
  userId: string;
  referral: NormalizedAdReferral;
  receivedAt?: string;
}

/**
 * Persist Meta ad referral attribution onto `ad_referrals`, `conversations`,
 * `contacts`, and tag the contact with `WhatsApp Ad` for easy filtering.
 * Best-effort: never throws into webhook processing.
 */
export async function recordAdReferral(
  db: SupabaseClient,
  args: RecordAdReferralArgs,
): Promise<void> {
  try {
    const {
      accountId,
      contactId,
      conversationId,
      messageId,
      userId,
      referral,
      receivedAt = new Date().toISOString(),
    } = args;

    await db.from('ad_referrals').upsert(
      {
        account_id: accountId,
        contact_id: contactId,
        conversation_id: conversationId,
        message_id: messageId,
        source_type: referral.sourceType,
        source_id: referral.sourceId,
        source_url: referral.sourceUrl,
        headline: referral.headline,
        body: referral.body,
        media_type: referral.mediaType,
        ctwa_clid: referral.ctwaClid,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
    );

    await Promise.all([
      db
        .from('conversations')
        .update({
          ad_source_id: referral.sourceId,
          ad_source_type: referral.sourceType,
          ad_headline: referral.headline,
          ad_body: referral.body,
          ad_ctwa_clid: referral.ctwaClid,
          ad_referred_at: receivedAt,
        })
        .eq('id', conversationId)
        .eq('account_id', accountId),
      db
        .from('contacts')
        .update({
          lead_source: 'whatsapp_ad',
          ad_headline: referral.headline,
        })
        .eq('id', contactId)
        .eq('account_id', accountId),
    ]);

    // Auto-tag contact as "WhatsApp Ad" so team & filters surface ad leads
    const { data: existingTag } = await db
      .from('tags')
      .select('id')
      .eq('account_id', accountId)
      .eq('name', AD_REFERRAL_TAG_NAME)
      .maybeSingle();

    let tagId = (existingTag as { id?: string } | null)?.id;
    if (!tagId) {
      const { data: createdTag } = await db
        .from('tags')
        .insert({
          account_id: accountId,
          user_id: userId,
          name: AD_REFERRAL_TAG_NAME,
          color: AD_REFERRAL_TAG_COLOR,
        })
        .select('id')
        .maybeSingle();
      tagId = (createdTag as { id?: string } | null)?.id;
    }

    if (tagId) {
      await db
        .from('contact_tags')
        .upsert(
          { contact_id: contactId, tag_id: tagId },
          { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
        );
    }
  } catch (err) {
    console.warn('[ad-referral] failed to record referral:', err);
  }
}
