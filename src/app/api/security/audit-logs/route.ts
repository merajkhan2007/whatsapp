import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';

/**
 * GET /api/security/audit-logs (OWNER-only)
 *
 * Returns recent RBAC audit logs and login history for the caller's workspace.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('owner');
    const { searchParams } = new URL(request.url);
    const actionFilter = searchParams.get('action')?.trim() || '';
    const limitParam = Number(searchParams.get('limit') || '100');
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(Math.floor(limitParam), 1), 200)
      : 100;

    let auditQuery = supabase
      .from('audit_logs')
      .select(
        'id, account_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata, ip_address, user_agent, created_at',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (actionFilter && actionFilter !== 'all') {
      auditQuery = auditQuery.eq('action', actionFilter);
    }

    const [{ data: logs, error: logsErr }, { data: logins, error: loginsErr }, { data: profiles }] =
      await Promise.all([
        auditQuery,
        supabase
          .from('login_history')
          .select('id, account_id, user_id, event_type, ip_address, user_agent, created_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('profiles')
          .select('user_id, full_name, email, account_role, is_active, last_login_at')
          .eq('account_id', accountId),
      ]);

    if (logsErr) {
      console.error('[GET /api/security/audit-logs] error:', logsErr);
      return NextResponse.json(
        { error: 'Failed to load audit logs' },
        { status: 500 },
      );
    }
    if (loginsErr) {
      console.error('[GET /api/security/audit-logs] login history error:', loginsErr);
      return NextResponse.json(
        { error: 'Failed to load login history' },
        { status: 500 },
      );
    }

    return NextResponse.json({
      auditLogs: logs ?? [],
      loginHistory: logins ?? [],
      members: profiles ?? [],
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
