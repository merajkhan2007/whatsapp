import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { recordAuditLog } from '@/lib/auth/audit';

/**
 * DELETE /api/conversations/[id] (OWNER-only)
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('owner');
    const { id } = await params;

    const { data, error } = await ctx.supabase
      .from('conversations')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id')
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: 'Failed to delete conversation' },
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
      action: 'conversation.deleted',
      resourceType: 'conversation',
      resourceId: id,
      request,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
