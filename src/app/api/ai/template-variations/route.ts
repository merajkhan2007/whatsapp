import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { loadAiConfig } from '@/lib/ai/config';
import { safeAdminDb } from '@/lib/ai/admin-client';
import {
  generateCampaignVariations,
  type CampaignCategory,
} from '@/lib/ai/campaign-generator';
import { AiError } from '@/lib/ai/types';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

/**
 * POST /api/ai/template-variations  (agent+)
 *
 * Uses the account's BYO AI provider key to generate up to 6 Meta-compliant
 * WhatsApp template variations for a campaign goal. Read-only: does not
 * save or submit anything to Meta until the user reviews and submits.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');

    const userLimit = checkRateLimit(`ai-campaign:${userId}`, RATE_LIMITS.aiDraft);
    if (!userLimit.success) return rateLimitResponse(userLimit);

    const accountLimit = checkRateLimit(
      `ai-campaign-acct:${accountId}`,
      RATE_LIMITS.aiDraftAccount,
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    const body = await request.json().catch(() => null);
    const goal = typeof body?.goal === 'string' ? body.goal.trim() : '';
    if (!goal || goal.length > 600) {
      return NextResponse.json(
        { error: 'goal is required (1-600 characters)' },
        { status: 400 },
      );
    }

    const category: CampaignCategory =
      body?.category === 'Utility' ? 'Utility' : 'Marketing';
    const language =
      typeof body?.language === 'string' && body.language.trim()
        ? body.language.trim()
        : 'en_US';
    const audienceNote =
      typeof body?.audience_note === 'string' ? body.audience_note.trim().slice(0, 300) : undefined;

    const config = await loadAiConfig(safeAdminDb(supabase), accountId, {
      requireActive: false,
    }).catch((err) => {
      console.error('[ai/template-variations] loadAiConfig error:', err);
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

    const variations = await generateCampaignVariations({
      config,
      goal,
      category,
      language,
      audienceNote,
    });

    return NextResponse.json({ variations });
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
