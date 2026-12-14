import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { loadAiConfig } from '@/lib/ai/config';
import { safeAdminDb } from '@/lib/ai/admin-client';
import { generateReply } from '@/lib/ai/generate';
import { latestUserMessage } from '@/lib/ai/query';
import {
  buildCrmAssistantSnapshot,
  formatCrmSnapshotForPrompt,
} from '@/lib/ai/assistant-context';
import { AiError, type ChatMessage } from '@/lib/ai/types';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');
const MAX_TURNS = 12;

/**
 * POST /api/ai/assistant  (agent+)
 *
 * In-app CRM AI Assistant: reads a bounded RLS-scoped snapshot of the
 * caller's contacts, tags, templates, recent broadcasts, and open deals,
 * then answers questions or suggests next actions using their BYO AI key.
 * Strictly read-only (never mutates CRM rows or sends WhatsApp messages).
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');

    const userLimit = checkRateLimit(`ai-assistant:${userId}`, RATE_LIMITS.aiDraft);
    if (!userLimit.success) return rateLimitResponse(userLimit);

    const accountLimit = checkRateLimit(
      `ai-assistant-acct:${accountId}`,
      RATE_LIMITS.aiDraftAccount,
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    const body = await request.json().catch(() => null);
    const rawMessages = Array.isArray(body?.messages) ? body.messages : null;
    if (!rawMessages) {
      return NextResponse.json({ error: t('ai.messagesRequired') }, { status: 400 });
    }

    const messages: ChatMessage[] = rawMessages
      .filter(
        (m: unknown): m is ChatMessage =>
          !!m &&
          typeof m === 'object' &&
          ((m as ChatMessage).role === 'user' ||
            (m as ChatMessage).role === 'assistant') &&
          typeof (m as ChatMessage).content === 'string' &&
          (m as ChatMessage).content.trim().length > 0,
      )
      .slice(-MAX_TURNS);

    if (messages.length === 0) {
      return NextResponse.json(
        { error: t('ai.sendMessageToTest') },
        { status: 400 },
      );
    }

    const config = await loadAiConfig(safeAdminDb(supabase), accountId, {
      requireActive: false,
    }).catch((err) => {
      console.error('[ai/assistant] loadAiConfig error:', err);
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

    const snapshot = await buildCrmAssistantSnapshot(
      supabase,
      accountId,
      latestUserMessage(messages),
    );
    const snapshotText = formatCrmSnapshotForPrompt(snapshot);

    const systemPrompt = [
      'You are the internal WhatsApp CRM Assistant for the workspace team.',
      'Answer concisely using ONLY the live CRM snapshot below. Never invent metrics, contacts, or template approvals that are not in the snapshot.',
      'If the user asks for something not present in the snapshot (for example, contacts beyond the top matches or payment data), say clearly what is shown and what is not available.',
      'You cannot send messages or modify records directly; when suggesting follow-ups, tell the user which page to use (Broadcasts → Retarget, Templates, or Contacts).',
      ...(config.systemPrompt?.trim()
        ? [`Business context:\n${config.systemPrompt.trim()}`]
        : []),
      `Live CRM snapshot:\n${snapshotText}`,
    ].join('\n\n');

    const { text } = await generateReply({ config, systemPrompt, messages });

    return NextResponse.json({
      reply: text,
      snapshot: {
        totalContacts: snapshot.totalContacts,
        recentBroadcasts: snapshot.recentBroadcasts.length,
        templates: snapshot.templates.length,
      },
    });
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
