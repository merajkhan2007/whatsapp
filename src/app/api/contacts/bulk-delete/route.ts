import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { recordAuditLog } from '@/lib/auth/audit';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

/**
 * POST /api/contacts/bulk-delete (OWNER-only)
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('owner');
    const limit = checkRateLimit(
      `bulkDeleteContacts:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      ids?: unknown;
      all?: unknown;
    } | null;

    if (body?.all === true) {
      const { error, count } = await ctx.supabase
        .from('contacts')
        .delete({ count: 'exact' })
        .eq('account_id', ctx.accountId);
      if (error) {
        return NextResponse.json(
          { error: 'Failed to delete contacts' },
          { status: 500 },
        );
      }
      await recordAuditLog({
        accountId: ctx.accountId,
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: 'leads.bulk_deleted',
        resourceType: 'contacts',
        resourceId: ctx.accountId,
        metadata: { mode: 'all', count: count ?? 0 },
        request,
      });
      return NextResponse.json({ ok: true, deleted: count ?? 0 });
    }

    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];

    if (ids.length === 0) {
      return NextResponse.json(
        { error: 'No contact ids provided' },
        { status: 400 },
      );
    }

    const { error, count } = await ctx.supabase
      .from('contacts')
      .delete({ count: 'exact' })
      .eq('account_id', ctx.accountId)
      .in('id', ids);

    if (error) {
      return NextResponse.json(
        { error: 'Failed to delete selected contacts' },
        { status: 500 },
      );
    }

    await recordAuditLog({
      accountId: ctx.accountId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: 'leads.bulk_deleted',
      resourceType: 'contacts',
      resourceId: ctx.accountId,
      metadata: { mode: 'selected', count: count ?? ids.length },
      request,
    });

    return NextResponse.json({ ok: true, deleted: count ?? ids.length });
  } catch (err) {
    return toErrorResponse(err);
  }
}
