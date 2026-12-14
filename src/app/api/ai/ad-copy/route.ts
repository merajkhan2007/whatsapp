import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { loadAiConfig } from '@/lib/ai/config';
import { safeAdminDb } from '@/lib/ai/admin-client';
import { generateAdCopyVariations } from '@/lib/ai/campaign-generator';
import { AiError } from '@/lib/ai/types';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

/**
 * POST /api/ai/ad-copy  (agent+)
 *
 * Generates Click-to-WhatsApp ad copy variations (headline, primary text,
 * CTA, and prefilled WhatsApp opener) using the account's BYO AI provider.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');

    const userLimit = checkRateLimit(`ai-adcopy:${userId}`, RATE_LIMITS.aiDraft);
    if (!userLimit.success) return rateLimitResponse(userLimit);

    const accountLimit = checkRateLimit(
      `ai-adcopy-acct:${accountId}`,
      RATE_LIMITS.aiDraftAccount,
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    const body = await request.json().catch(() => null);
    const offer = typeof body?.offer === 'string' ? body.offer.trim() : '';
    if (!offer || offer.length > 600) {
      return NextResponse.json(
        { error: 'offer is required (1-600 characters)' },
        { status: 400 },
      );
    }

    const audience =
      typeof body?.audience === 'string' ? body.audience.trim().slice(0, 300) : undefined;
    const businessName =
      typeof body?.business_name === 'string'
        ? body.business_name.trim().slice(0, 120)
        : undefined;

    const config = await loadAiConfig(safeAdminDb(supabase), accountId, {
      requireActive: false,
    }).catch((err) => {
      console.error('[ai/ad-copy] loadAiConfig error:', err);
      throw new AiError(t('ai.storedKeyUndecryptable'), {
        code: 'key_decrypt_failed',
        status: 400,
      });
    });

    if (!config) {
      return NextResponse.json(
        { error: t('ai.noAgentConfigured'), code: 'ai_not_configured' },
        { status: 400 },
      );
    }

    const ads = await generateAdCopyVariations({
      config,
      offer,
      audience,
      businessName,
    });

    return NextResponse.json({ ads });
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      );
    }
    return toErrorResponse(err);
  }
}
