import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { recordAuditLog } from '@/lib/auth/audit';

/**
 * DELETE /api/contacts/[id] (OWNER-only)
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('owner');
    const { id } = await params;

    const { data, error } = await ctx.supabase
      .from('contacts')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id, name, phone')
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: 'Failed to delete contact' },
        { status: 500 },
      );
    }
    if (!data) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    await recordAuditLog({
      accountId: ctx.accountId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: 'lead.deleted',
      resourceType: 'contact',
      resourceId: id,
      metadata: { name: data.name ?? null, phone: data.phone ?? null },
      request,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
