import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { recordAuditLog } from '@/lib/auth/audit';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('owner');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      active?: unknown;
    } | null;

    if (typeof body?.active !== 'boolean') {
      return NextResponse.json({ error: 'active boolean is required' }, { status: 400 });
    }

    const { data, error } = await ctx.supabase
      .from('webhook_endpoints')
      .update({ active: body.active })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id, active')
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: 'Failed to update webhook' }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: 'Webhook not found' }, { status: 404 });
    }

    await recordAuditLog({
      accountId: ctx.accountId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: 'integration.webhook_updated',
      resourceType: 'webhook_endpoint',
      resourceId: id,
      metadata: { operation: 'toggle', active: body.active },
      request,
    });

    return NextResponse.json({ webhook: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('owner');
    const { id } = await params;

    const { error } = await ctx.supabase
      .from('webhook_endpoints')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId);

    if (error) {
      return NextResponse.json({ error: 'Failed to delete webhook' }, { status: 500 });
    }

    await recordAuditLog({
      accountId: ctx.accountId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: 'integration.webhook_updated',
      resourceType: 'webhook_endpoint',
      resourceId: id,
      metadata: { operation: 'delete' },
      request,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
