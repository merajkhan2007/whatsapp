import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';

/**
 * GET /api/account/team-activity (OWNER-only)
 *
 * Returns per-member operational activity counts (assigned conversations,
 * open conversations, assigned school visits, last login).
 */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('owner');

    const [{ data: conversations }, { data: visits }, { data: logins }] =
      await Promise.all([
        supabase
          .from('conversations')
          .select('assigned_agent_id, status')
          .eq('account_id', accountId)
          .not('assigned_agent_id', 'is', null),
        supabase
          .from('school_visit_requests')
          .select('assigned_staff_id, status')
          .eq('account_id', accountId)
          .not('assigned_staff_id', 'is', null),
        supabase
          .from('login_history')
          .select('user_id, event_type, created_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

    const activity: Record<
      string,
      {
        assignedConversations: number;
        openConversations: number;
        assignedVisits: number;
        recentLoginCount: number;
      }
    > = {};

    const ensure = (uid: string) => {
      if (!activity[uid]) {
        activity[uid] = {
          assignedConversations: 0,
          openConversations: 0,
          assignedVisits: 0,
          recentLoginCount: 0,
        };
      }
      return activity[uid];
    };

    for (const row of conversations ?? []) {
      const uid = row.assigned_agent_id as string | null;
      if (!uid) continue;
      const entry = ensure(uid);
      entry.assignedConversations += 1;
      if (row.status !== 'closed') entry.openConversations += 1;
    }

    for (const row of visits ?? []) {
      const uid = row.assigned_staff_id as string | null;
      if (!uid) continue;
      const entry = ensure(uid);
      entry.assignedVisits += 1;
    }

    for (const row of logins ?? []) {
      const uid = row.user_id as string | null;
      if (!uid) continue;
      if (row.event_type === 'login') {
        ensure(uid).recentLoginCount += 1;
      }
    }

    return NextResponse.json({ activity });
  } catch (err) {
    return toErrorResponse(err);
  }
}
