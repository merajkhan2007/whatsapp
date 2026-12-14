import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { updateSchoolVisit } from '@/lib/school-visits/booking';
import type { VisitStaffAction } from '@/lib/school-visits/validation';
import type { SchoolVisitAuditLog, SchoolVisitRequest } from '@/types';

const VALID_ACTIONS: readonly VisitStaffAction[] = [
  'confirm',
  'reschedule',
  'cancel',
  'complete',
  'assign',
  'update',
];

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/school-visits/[id] (viewer+)
 *
 * Returns one visit request, its linked contact, assigned staff member,
 * and chronological audit log entries.
 */
export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { id } = await params;

    const { data: visit, error } = await supabase
      .from('school_visit_requests')
      .select('*')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: 'Failed to load visit details' },
        { status: 500 },
      );
    }
    if (!visit) {
      return NextResponse.json(
        { error: 'School visit request not found' },
        { status: 404 },
      );
    }

    const row = visit as SchoolVisitRequest;

    const [{ data: contact }, { data: auditRows }, { data: staffMembers }] =
      await Promise.all([
        supabase
          .from('contacts')
          .select('id, name, phone, email')
          .eq('id', row.contact_id)
          .eq('account_id', accountId)
          .maybeSingle(),
        supabase
          .from('school_visit_audit_logs')
          .select('*')
          .eq('visit_id', row.id)
          .eq('account_id', accountId)
          .order('created_at', { ascending: false }),
        supabase
          .from('profiles')
          .select('user_id, full_name, email')
          .eq('account_id', accountId),
      ]);

    const nameByUserId = new Map(
      (staffMembers ?? []).map((m) => [
        m.user_id,
        m.full_name?.trim() || m.email || null,
      ]),
    );
    const staffByUserId = new Map(
      (staffMembers ?? []).map((m) => [m.user_id, m]),
    );

    const auditLogs = ((auditRows ?? []) as SchoolVisitAuditLog[]).map((l) => ({
      ...l,
      actor_name: l.actor_user_id
        ? (nameByUserId.get(l.actor_user_id) ?? null)
        : l.actor_type === 'ai'
          ? 'AI Assistant'
          : 'System',
    }));

    return NextResponse.json({
      visit: {
        ...row,
        contact: contact ?? null,
        assigned_staff: row.assigned_staff_id
          ? (staffByUserId.get(row.assigned_staff_id) ?? null)
          : null,
      },
      auditLogs,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * PATCH /api/school-visits/[id] (agent+)
 *
 * Performs a staff action (confirm, reschedule, cancel, complete, assign, update),
 * records the audit trail, and notifies the parent on WhatsApp for
 * confirm / reschedule / cancel.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId, role } = await requireRole('agent');
    const limit = checkRateLimit(`school-visits:${userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;

    // Enforce visit-level RBAC before calling service-role helper:
    // Agents can only update visits assigned to them or unassigned;
    // assigning to another staff member is OWNER-only.
    const { data: existingVisit, error: lookupErr } = await supabase
      .from('school_visit_requests')
      .select('id, assigned_staff_id')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();

    if (lookupErr) {
      return NextResponse.json(
        { error: 'Failed to load visit details' },
        { status: 500 },
      );
    }
    if (!existingVisit) {
      return NextResponse.json(
        { error: 'School visit request not found or access denied' },
        { status: 403 },
      );
    }
    if (
      role === 'agent' &&
      existingVisit.assigned_staff_id &&
      existingVisit.assigned_staff_id !== userId
    ) {
      return NextResponse.json(
        { error: 'This school visit is assigned to another staff member' },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 },
      );
    }

    const action = typeof body.action === 'string' ? body.action.trim() : '';
    if (!VALID_ACTIONS.includes(action as VisitStaffAction)) {
      return NextResponse.json(
        { error: 'Unsupported school visit action' },
        { status: 400 },
      );
    }

    if (action === 'assign' && role !== 'owner') {
      return NextResponse.json(
        { error: 'Only the workspace owner can assign school visits' },
        { status: 403 },
      );
    }

    const result = await updateSchoolVisit(supabaseAdmin(), {
      accountId,
      visitId: id,
      actorUserId: userId,
      action: action as VisitStaffAction,
      preferredDate:
        typeof body.preferred_date === 'string'
          ? body.preferred_date
          : undefined,
      preferredTime:
        typeof body.preferred_time === 'string'
          ? body.preferred_time
          : undefined,
      assignedStaffId:
        'assigned_staff_id' in body
          ? typeof body.assigned_staff_id === 'string' &&
            body.assigned_staff_id.trim()
            ? body.assigned_staff_id.trim()
            : null
          : undefined,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      note: typeof body.note === 'string' ? body.note : undefined,
      parentName:
        typeof body.parent_name === 'string' ? body.parent_name : undefined,
      childName:
        typeof body.child_name === 'string' ? body.child_name : undefined,
      admissionClass:
        typeof body.admission_class === 'string'
          ? body.admission_class
          : undefined,
    });

    if (!result.booking) {
      return NextResponse.json(
        { error: result.error ?? 'Failed to update visit' },
        { status: result.statusCode ?? 400 },
      );
    }

    return NextResponse.json({
      booking: result.booking,
      whatsappSent: result.whatsappSent,
      whatsappError: result.whatsappError,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/school-visits/[id] (admin+)
 */
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('owner');
    const { id } = await params;

    const { error } = await supabase
      .from('school_visit_requests')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId);

    if (error) {
      return NextResponse.json(
        { error: 'Failed to delete school visit request' },
        { status: 500 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
