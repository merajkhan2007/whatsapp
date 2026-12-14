import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { recordAuditLog } from '@/lib/auth/audit';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

/**
 * POST /api/conversations/[id]/assign (OWNER-only)
 *
 * Assigns or unassigns a conversation to a workspace team member,
 * synced to `conversation_assignments` via trigger, and records an audit event.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('owner');
    const limit = checkRateLimit(`assign:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      assigned_agent_id?: unknown;
    } | null;

    const assignedAgentId =
      typeof body?.assigned_agent_id === 'string' &&
      body.assigned_agent_id.trim().length > 0
        ? body.assigned_agent_id.trim()
        : null;

    if (assignedAgentId) {
      const { data: member } = await ctx.supabase
        .from('profiles')
        .select('user_id, is_active')
        .eq('account_id', ctx.accountId)
        .eq('user_id', assignedAgentId)
        .maybeSingle();

      if (!member) {
        return NextResponse.json(
          { error: 'Selected user is not a member of this workspace' },
          { status: 400 },
        );
      }
      if (member.is_active === false) {
        return NextResponse.json(
          { error: 'Cannot assign conversations to a deactivated user' },
          { status: 400 },
        );
      }
    }

    const { data, error } = await ctx.supabase
      .from('conversations')
      .update({ assigned_agent_id: assignedAgentId })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id, assigned_agent_id')
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: 'Failed to assign conversation' },
        { status: 500 },
      );
    }
    if (!data) {
      return NextResponse.json(
        { error: 'Conversation not found' },
        { status: 404 },
      );
    }

    await recordAuditLog({
      accountId: ctx.accountId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: assignedAgentId
        ? 'conversation.assigned'
        : 'conversation.unassigned',
      resourceType: 'conversation',
      resourceId: id,
      metadata: { assigned_agent_id: assignedAgentId },
      request,
    });

    return NextResponse.json({
      ok: true,
      assigned_agent_id: data.assigned_agent_id ?? null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
