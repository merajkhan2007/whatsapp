import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { recordAuditLog } from '@/lib/auth/audit';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

/**
 * GET /api/security/webhooks (OWNER-only)
 * POST /api/security/webhooks (OWNER-only)
 */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('owner');
    const { data, error } = await supabase
      .from('webhook_endpoints')
      .select('id, url, description, events, active, created_at, updated_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false });

    if (error) {
      return NextResponse.json(
        { error: 'Failed to load webhooks' },
        { status: 500 },
      );
    }
    return NextResponse.json({ webhooks: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('owner');
    const limit = checkRateLimit(`admin:webhook:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      url?: unknown;
      description?: unknown;
      events?: unknown;
    } | null;

    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!url || (!url.startsWith('https://') && !url.startsWith('http://'))) {
      return NextResponse.json(
        { error: 'A valid HTTP/HTTPS webhook URL is required' },
        { status: 400 },
      );
    }

    const description =
      typeof body?.description === 'string' ? body.description.trim().slice(0, 200) : null;
    const events = Array.isArray(body?.events)
      ? body.events.filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
      : ['message.received', 'message.sent'];

    const secret = `whsec_${crypto.randomBytes(24).toString('hex')}`;

    const { data, error } = await ctx.supabase
      .from('webhook_endpoints')
      .insert({
        account_id: ctx.accountId,
        created_by: ctx.userId,
        url,
        description,
        events,
        secret,
        active: true,
      })
      .select('id, url, description, events, active, created_at')
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: 'Failed to create webhook endpoint' },
        { status: 500 },
      );
    }

    await recordAuditLog({
      accountId: ctx.accountId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: 'integration.webhook_updated',
      resourceType: 'webhook_endpoint',
      resourceId: data.id,
      metadata: { operation: 'create', url, events },
      request,
    });

    return NextResponse.json({ webhook: data, secret }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
