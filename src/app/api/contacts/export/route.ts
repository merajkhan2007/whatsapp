import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { recordAuditLog } from '@/lib/auth/audit';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

function escapeCsv(val: unknown): string {
  const s = val == null ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * GET /api/contacts/export (OWNER-only)
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireRole('owner');
    const limit = checkRateLimit(`export:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const { data, error } = await ctx.supabase
      .from('contacts')
      .select('id, name, phone, email, company, created_at')
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false })
      .limit(10000);

    if (error) {
      return NextResponse.json(
        { error: 'Failed to export contacts' },
        { status: 500 },
      );
    }

    const rows = data ?? [];
    const header = ['id', 'name', 'phone', 'email', 'company', 'created_at'].join(',');
    const body = rows
      .map((r) =>
        [
          escapeCsv(r.id),
          escapeCsv(r.name),
          escapeCsv(r.phone),
          escapeCsv(r.email),
          escapeCsv(r.company),
          escapeCsv(r.created_at),
        ].join(','),
      )
      .join('\n');

    await recordAuditLog({
      accountId: ctx.accountId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: 'data.exported',
      resourceType: 'contacts',
      resourceId: ctx.accountId,
      metadata: { count: rows.length, format: 'csv' },
      request,
    });

    return new Response(`${header}\n${body}`, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="contacts-export.csv"',
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
