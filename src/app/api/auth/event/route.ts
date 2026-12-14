import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { recordAuditLog, recordLoginEvent } from '@/lib/auth/audit';

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as {
      event?: unknown;
    } | null;
    const event = body?.event === 'logout' ? 'logout' : 'login';

    const db =
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
        ? supabaseAdmin()
        : supabase;

    const { data: profile } = await db
      .from('profiles')
      .select('account_id, account_role, is_active')
      .eq('user_id', user.id)
      .maybeSingle();

    if (!profile?.account_id) {
      return NextResponse.json({ ok: true });
    }

    if (event === 'login' && profile.is_active === false) {
      await recordLoginEvent({
        accountId: profile.account_id,
        userId: user.id,
        eventType: 'login_blocked_deactivated',
        request,
      });
      await recordAuditLog({
        accountId: profile.account_id,
        actorUserId: user.id,
        actorRole: profile.account_role,
        action: 'auth.login_blocked_deactivated',
        resourceType: 'session',
        resourceId: user.id,
        request,
      });
      return NextResponse.json(
        {
          error:
            'Your account has been deactivated. Contact your workspace owner.',
          deactivated: true,
        },
        { status: 403 },
      );
    }

    await recordLoginEvent({
      accountId: profile.account_id,
      userId: user.id,
      eventType: event,
      request,
    });

    await recordAuditLog({
      accountId: profile.account_id,
      actorUserId: user.id,
      actorRole: profile.account_role,
      action: event === 'logout' ? 'auth.logout' : 'auth.login',
      resourceType: 'session',
      resourceId: user.id,
      request,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[POST /api/auth/event] error:', err);
    return NextResponse.json({ ok: true });
  }
}
