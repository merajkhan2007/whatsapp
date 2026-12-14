import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  SchoolVisitEnquirySource,
  SchoolVisitRequest,
  SchoolVisitStatus,
} from '@/types';
import { findExistingContact, isExactMatch, isUniqueViolation } from '@/lib/contacts/dedupe';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';
import { engineSendText } from '@/lib/flows/meta-send';
import {
  ACTIVE_VISIT_STATUSES,
  buildParentNotificationMessage,
  isValidStatusTransition,
  normalizeVisitDate,
  normalizeVisitTime,
  type VisitStaffAction,
} from './validation';

export interface ActiveVisitSummary {
  id: string;
  status: SchoolVisitStatus;
  preferred_date: string;
  preferred_time: string;
  child_name: string;
  admission_class: string;
}

export interface CreateSchoolVisitParams {
  accountId: string;
  actorUserId?: string | null;
  actorType: 'staff' | 'ai' | 'system';
  contactId?: string | null;
  conversationId?: string | null;
  parentName: string;
  whatsappNumber: string;
  childName: string;
  admissionClass: string;
  preferredDate: string;
  preferredTime: string;
  enquirySource: SchoolVisitEnquirySource;
  assignedStaffId?: string | null;
  notes?: string | null;
}

export interface CreateSchoolVisitResult {
  booking: SchoolVisitRequest | null;
  created: boolean;
  duplicate: boolean;
  error?: string;
}

/**
 * Fetches the contact's active (open) school visit, if any, so the AI
 * assistant knows not to create duplicate requests.
 */
export async function loadActiveVisitForContact(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<ActiveVisitSummary | null> {
  const { data, error } = await db
    .from('school_visit_requests')
    .select('id, status, preferred_date, preferred_time, child_name, admission_class')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .in('status', [...ACTIVE_VISIT_STATUSES])
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data as ActiveVisitSummary;
}

async function resolveContactAndConversation(
  db: SupabaseClient,
  params: CreateSchoolVisitParams,
): Promise<{
  contactId: string;
  conversationId: string | null;
  phone: string;
} | null> {
  const cleanName = params.parentName.trim();
  const normalizedPhone = normalizePhone(params.whatsappNumber);
  const formattedPhone = normalizedPhone
    ? `+${normalizedPhone}`
    : params.whatsappNumber.trim();

  let contactId = params.contactId ?? null;
  let existingName: string | null = null;
  let existingPhone = formattedPhone;

  if (contactId) {
    const { data: contactRow } = await db
      .from('contacts')
      .select('id, name, phone')
      .eq('id', contactId)
      .eq('account_id', params.accountId)
      .maybeSingle();
    if (!contactRow) return null;
    existingName = contactRow.name ?? null;
    existingPhone = contactRow.phone || formattedPhone;
  } else {
    const matched = await findExistingContact(
      db,
      params.accountId,
      formattedPhone,
    );
    if (matched && isExactMatch(matched, formattedPhone)) {
      contactId = matched.id;
      existingName = matched.name ?? null;
      existingPhone = matched.phone || formattedPhone;
    } else if (matched) {
      contactId = matched.id;
      existingName = matched.name ?? null;
      existingPhone = matched.phone || formattedPhone;
    }
  }

  if (!contactId) {
    const ownerUserId = params.actorUserId;
    if (!ownerUserId) return null;

    const { data: inserted, error: insertErr } = await db
      .from('contacts')
      .insert({
        account_id: params.accountId,
        user_id: ownerUserId,
        name: cleanName || null,
        phone: formattedPhone,
      })
      .select('id, name, phone')
      .single();

    if (insertErr) {
      if (isUniqueViolation(insertErr)) {
        const retried = await findExistingContact(
          db,
          params.accountId,
          formattedPhone,
        );
        if (!retried) return null;
        contactId = retried.id;
        existingName = retried.name ?? null;
        existingPhone = retried.phone || formattedPhone;
      } else {
        console.error('[school-visits] failed to create contact:', insertErr);
        return null;
      }
    } else if (inserted) {
      contactId = inserted.id;
      existingName = inserted.name ?? null;
      existingPhone = inserted.phone || formattedPhone;
    }
  }

  if (!contactId) return null;

  // Enrich contact name if the CRM contact currently has no name.
  if (!existingName?.trim() && cleanName) {
    await db
      .from('contacts')
      .update({ name: cleanName })
      .eq('id', contactId)
      .eq('account_id', params.accountId);
  }

  let conversationId = params.conversationId ?? null;
  if (conversationId) {
    const { data: convRow } = await db
      .from('conversations')
      .select('id')
      .eq('id', conversationId)
      .eq('account_id', params.accountId)
      .maybeSingle();
    if (!convRow) conversationId = null;
  }

  if (!conversationId) {
    const { data: existingConv } = await db
      .from('conversations')
      .select('id')
      .eq('account_id', params.accountId)
      .eq('contact_id', contactId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingConv) {
      conversationId = existingConv.id;
    } else if (params.actorUserId) {
      const { data: createdConv } = await db
        .from('conversations')
        .insert({
          account_id: params.accountId,
          user_id: params.actorUserId,
          contact_id: contactId,
          status: 'open',
          last_message_text: '',
          last_message_at: new Date().toISOString(),
        })
        .select('id')
        .maybeSingle();
      if (createdConv) conversationId = createdConv.id;
    }
  }

  return { contactId, conversationId, phone: existingPhone };
}

async function notifyAdmissionsTeam(
  db: SupabaseClient,
  args: {
    accountId: string;
    actorUserId?: string | null;
    contactId: string;
    conversationId: string | null;
    parentName: string;
    childName: string;
    admissionClass: string;
    preferredDate: string;
    preferredTime: string;
  },
): Promise<void> {
  try {
    const { data: members } = await db
      .from('profiles')
      .select('user_id, account_role')
      .eq('account_id', args.accountId)
      .in('account_role', ['owner', 'admin', 'agent']);

    if (!members || members.length === 0) return;

    const title = `New school visit request: ${args.parentName}`;
    const body = `${args.childName} (${args.admissionClass}) requested ${args.preferredDate} at ${args.preferredTime}.`;

    const rows = members.map((m) => ({
      account_id: args.accountId,
      user_id: m.user_id,
      type: 'school_visit_requested' as const,
      conversation_id: args.conversationId,
      contact_id: args.contactId,
      actor_user_id: args.actorUserId ?? null,
      title,
      body,
    }));

    const { error } = await db.from('notifications').insert(rows);
    if (error) {
      console.warn('[school-visits] notification insert failed:', error.message);
    }
  } catch (err) {
    console.warn('[school-visits] notifyAdmissionsTeam failed:', err);
  }
}

/**
 * Shared backend booking function used by both the AI auto-reply engine
 * and the `POST /api/school-visits` staff endpoint.
 *
 * - Links to existing CRM contact and conversation (no duplicate leads).
 * - Prevents duplicate active visit bookings for the same contact.
 * - Writes the initial audit log entry and notifies the admissions team.
 */
export async function createSchoolVisitBooking(
  db: SupabaseClient,
  params: CreateSchoolVisitParams,
): Promise<CreateSchoolVisitResult> {
  const parentName = params.parentName.trim();
  const childName = params.childName.trim();
  const admissionClass = params.admissionClass.trim();
  const preferredDate = normalizeVisitDate(params.preferredDate);
  const preferredTime = normalizeVisitTime(params.preferredTime);

  if (!parentName || !childName || !admissionClass) {
    return {
      booking: null,
      created: false,
      duplicate: false,
      error: 'Parent name, child name, and admission class are required.',
    };
  }
  if (!preferredDate || !preferredTime) {
    return {
      booking: null,
      created: false,
      duplicate: false,
      error: 'Valid preferred date (YYYY-MM-DD) and preferred time are required.',
    };
  }

  const resolved = await resolveContactAndConversation(db, params);
  if (!resolved) {
    return {
      booking: null,
      created: false,
      duplicate: false,
      error: 'Could not link visit request to a CRM contact.',
    };
  }

  // Check for existing active booking before inserting.
  const { data: existingActive } = await db
    .from('school_visit_requests')
    .select('*')
    .eq('account_id', params.accountId)
    .eq('contact_id', resolved.contactId)
    .in('status', [...ACTIVE_VISIT_STATUSES])
    .limit(1)
    .maybeSingle();

  if (existingActive) {
    return {
      booking: existingActive as SchoolVisitRequest,
      created: false,
      duplicate: true,
    };
  }

  const { data: inserted, error: insertErr } = await db
    .from('school_visit_requests')
    .insert({
      account_id: params.accountId,
      contact_id: resolved.contactId,
      conversation_id: resolved.conversationId,
      parent_name: parentName,
      whatsapp_number: resolved.phone,
      child_name: childName,
      admission_class: admissionClass,
      preferred_date: preferredDate,
      preferred_time: preferredTime,
      enquiry_source: params.enquirySource,
      status: 'pending_confirmation',
      assigned_staff_id: params.assignedStaffId ?? null,
      notes: params.notes?.trim() || null,
      created_by: params.actorUserId ?? null,
    })
    .select('*')
    .single();

  if (insertErr) {
    if (isUniqueViolation(insertErr)) {
      const { data: raced } = await db
        .from('school_visit_requests')
        .select('*')
        .eq('account_id', params.accountId)
        .eq('contact_id', resolved.contactId)
        .in('status', [...ACTIVE_VISIT_STATUSES])
        .limit(1)
        .maybeSingle();
      if (raced) {
        return {
          booking: raced as SchoolVisitRequest,
          created: false,
          duplicate: true,
        };
      }
    }
    return {
      booking: null,
      created: false,
      duplicate: false,
      error: insertErr.message,
    };
  }

  const booking = inserted as SchoolVisitRequest;

  await db.from('school_visit_audit_logs').insert({
    visit_id: booking.id,
    account_id: params.accountId,
    actor_user_id: params.actorUserId ?? null,
    actor_type: params.actorType,
    action: 'created',
    from_status: null,
    to_status: 'pending_confirmation',
    new_date: booking.preferred_date,
    new_time: booking.preferred_time,
    note: booking.notes ?? `Requested via ${params.enquirySource}`,
  });

  await notifyAdmissionsTeam(db, {
    accountId: params.accountId,
    actorUserId: params.actorUserId,
    contactId: resolved.contactId,
    conversationId: resolved.conversationId,
    parentName,
    childName,
    admissionClass,
    preferredDate,
    preferredTime,
  });

  return { booking, created: true, duplicate: false };
}

export interface UpdateSchoolVisitParams {
  accountId: string;
  visitId: string;
  actorUserId: string;
  action: VisitStaffAction;
  preferredDate?: string;
  preferredTime?: string;
  assignedStaffId?: string | null;
  reason?: string | null;
  note?: string | null;
  parentName?: string;
  childName?: string;
  admissionClass?: string;
}

export interface UpdateSchoolVisitResult {
  booking: SchoolVisitRequest | null;
  whatsappSent: boolean;
  whatsappError?: string;
  error?: string;
  statusCode?: number;
}

/**
 * Transitions a visit booking's status or metadata, writes an immutable
 * audit log entry, and dispatches WhatsApp notifications on confirm,
 * reschedule, or cancel.
 */
export async function updateSchoolVisit(
  db: SupabaseClient,
  params: UpdateSchoolVisitParams,
): Promise<UpdateSchoolVisitResult> {
  const { data: existingRow, error: fetchErr } = await db
    .from('school_visit_requests')
    .select('*')
    .eq('id', params.visitId)
    .eq('account_id', params.accountId)
    .maybeSingle();

  if (fetchErr) {
    return {
      booking: null,
      whatsappSent: false,
      error: fetchErr.message,
      statusCode: 500,
    };
  }
  if (!existingRow) {
    return {
      booking: null,
      whatsappSent: false,
      error: 'School visit request not found.',
      statusCode: 404,
    };
  }

  const current = existingRow as SchoolVisitRequest;

  if (!isValidStatusTransition(current.status, params.action)) {
    return {
      booking: null,
      whatsappSent: false,
      error: `Cannot ${params.action} a visit that is ${current.status}.`,
      statusCode: 400,
    };
  }

  if (params.assignedStaffId) {
    const { data: member } = await db
      .from('profiles')
      .select('user_id')
      .eq('account_id', params.accountId)
      .eq('user_id', params.assignedStaffId)
      .maybeSingle();
    if (!member) {
      return {
        booking: null,
        whatsappSent: false,
        error: 'Assigned staff member must belong to this workspace.',
        statusCode: 400,
      };
    }
  }

  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {};
  let nextStatus: SchoolVisitStatus = current.status;
  let newDate = current.preferred_date;
  let newTime = current.preferred_time;
  let auditNote = params.note?.trim() || null;

  switch (params.action) {
    case 'confirm': {
      nextStatus = 'confirmed';
      patch.status = 'confirmed';
      patch.confirmed_at = nowIso;
      if (params.assignedStaffId !== undefined) {
        patch.assigned_staff_id = params.assignedStaffId;
      }
      break;
    }
    case 'reschedule': {
      const normalizedDate = params.preferredDate
        ? normalizeVisitDate(params.preferredDate)
        : null;
      const normalizedTime = params.preferredTime
        ? normalizeVisitTime(params.preferredTime)
        : null;
      if (!normalizedDate || !normalizedTime) {
        return {
          booking: null,
          whatsappSent: false,
          error: 'New preferred date (YYYY-MM-DD) and time are required to reschedule.',
          statusCode: 400,
        };
      }
      nextStatus = 'rescheduled';
      newDate = normalizedDate;
      newTime = normalizedTime;
      patch.status = 'rescheduled';
      patch.preferred_date = normalizedDate;
      patch.preferred_time = normalizedTime;
      patch.reschedule_reason = params.reason?.trim() || null;
      auditNote = params.reason?.trim() || auditNote;
      break;
    }
    case 'cancel': {
      nextStatus = 'cancelled';
      patch.status = 'cancelled';
      patch.cancelled_at = nowIso;
      patch.cancellation_reason = params.reason?.trim() || null;
      auditNote = params.reason?.trim() || auditNote;
      break;
    }
    case 'complete': {
      nextStatus = 'completed';
      patch.status = 'completed';
      patch.completed_at = nowIso;
      break;
    }
    case 'assign': {
      patch.assigned_staff_id = params.assignedStaffId ?? null;
      break;
    }
    case 'update': {
      if (params.parentName?.trim()) patch.parent_name = params.parentName.trim();
      if (params.childName?.trim()) patch.child_name = params.childName.trim();
      if (params.admissionClass?.trim()) {
        patch.admission_class = params.admissionClass.trim();
      }
      if (params.note !== undefined) patch.notes = params.note?.trim() || null;
      if (params.assignedStaffId !== undefined) {
        patch.assigned_staff_id = params.assignedStaffId;
      }
      break;
    }
  }

  const { data: updatedRow, error: upErr } = await db
    .from('school_visit_requests')
    .update(patch)
    .eq('id', current.id)
    .eq('account_id', params.accountId)
    .select('*')
    .single();

  if (upErr || !updatedRow) {
    return {
      booking: null,
      whatsappSent: false,
      error: upErr?.message ?? 'Failed to update school visit.',
      statusCode: 500,
    };
  }

  const updated = updatedRow as SchoolVisitRequest;

  await db.from('school_visit_audit_logs').insert({
    visit_id: updated.id,
    account_id: params.accountId,
    actor_user_id: params.actorUserId,
    actor_type: 'staff',
    action: params.action,
    from_status: current.status,
    to_status: nextStatus,
    previous_date: current.preferred_date,
    previous_time: current.preferred_time,
    new_date: newDate,
    new_time: newTime,
    note: auditNote,
  });

  let whatsappSent = false;
  let whatsappError: string | undefined;

  if (
    params.action === 'confirm' ||
    params.action === 'reschedule' ||
    params.action === 'cancel'
  ) {
    if (updated.conversation_id) {
      try {
        const { data: acct } = await db
          .from('accounts')
          .select('name')
          .eq('id', params.accountId)
          .maybeSingle();

        const messageText = buildParentNotificationMessage({
          action: params.action,
          parentName: updated.parent_name,
          childName: updated.child_name,
          admissionClass: updated.admission_class,
          preferredDate: updated.preferred_date,
          preferredTime: updated.preferred_time,
          reason:
            params.action === 'reschedule'
              ? updated.reschedule_reason
              : params.action === 'cancel'
                ? updated.cancellation_reason
                : null,
          schoolName: acct?.name ?? null,
        });

        await engineSendText({
          accountId: params.accountId,
          userId: params.actorUserId,
          conversationId: updated.conversation_id,
          contactId: updated.contact_id,
          text: messageText,
        });
        whatsappSent = true;
      } catch (err) {
        whatsappError = err instanceof Error ? err.message : String(err);
        console.warn(
          '[school-visits] WhatsApp status notification failed (status updated):',
          whatsappError,
        );
      }
    } else {
      whatsappError = 'No linked WhatsApp conversation for this parent.';
    }
  }

  return { booking: updated, whatsappSent, whatsappError };
}
