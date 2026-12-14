import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { createSchoolVisitBooking } from '@/lib/school-visits/booking';
import {
  ALL_VISIT_STATUSES,
  VALID_ENQUIRY_SOURCES,
  computeVisitStats,
  normalizeVisitDate,
} from '@/lib/school-visits/validation';
import type {
  SchoolVisitEnquirySource,
  SchoolVisitRequest,
  SchoolVisitStatus,
} from '@/types';

/**
 * GET /api/school-visits (viewer+)
 *
 * Lists visit requests for the current workspace with optional filtering
 * by status, date/range, assigned staff, and search term, plus workspace-wide
 * dashboard stats.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { searchParams } = new URL(request.url);

    const statusParam = searchParams.get('status')?.trim() ?? '';
    const dateParam = searchParams.get('date')?.trim() ?? '';
    const dateFromParam = searchParams.get('date_from')?.trim() ?? '';
    const dateToParam = searchParams.get('date_to')?.trim() ?? '';
    const staffParam = searchParams.get('assigned_staff_id')?.trim() ?? '';
    const searchParam = searchParams.get('search')?.trim().toLowerCase() ?? '';

    const { data: statusRows, error: statsErr } = await supabase
      .from('school_visit_requests')
      .select('status')
      .eq('account_id', accountId);

    if (statsErr) {
      console.error('[school-visits GET] stats error:', statsErr);
      return NextResponse.json(
        { error: 'Failed to load school visits' },
        { status: 500 },
      );
    }

    const stats = computeVisitStats(
      (statusRows ?? []) as { status: SchoolVisitStatus }[],
    );

    let query = supabase
      .from('school_visit_requests')
      .select('*')
      .eq('account_id', accountId)
      .order('preferred_date', { ascending: true })
      .order('created_at', { ascending: false });

    if (
      statusParam &&
      statusParam !== 'all' &&
      ALL_VISIT_STATUSES.includes(statusParam as SchoolVisitStatus)
    ) {
      query = query.eq('status', statusParam);
    }

    const exactDate = dateParam ? normalizeVisitDate(dateParam) : null;
    if (exactDate) {
      query = query.eq('preferred_date', exactDate);
    } else {
      const fromDate = dateFromParam ? normalizeVisitDate(dateFromParam) : null;
      const toDate = dateToParam ? normalizeVisitDate(dateToParam) : null;
      if (fromDate) query = query.gte('preferred_date', fromDate);
      if (toDate) query = query.lte('preferred_date', toDate);
    }

    if (staffParam === 'unassigned') {
      query = query.is('assigned_staff_id', null);
    } else if (staffParam && staffParam !== 'all') {
      query = query.eq('assigned_staff_id', staffParam);
    }

    const { data: visitRows, error: listErr } = await query;
    if (listErr) {
      console.error('[school-visits GET] list error:', listErr);
      return NextResponse.json(
        { error: 'Failed to load school visits' },
        { status: 500 },
      );
    }

    let visits = (visitRows ?? []) as SchoolVisitRequest[];

    if (searchParam) {
      visits = visits.filter(
        (v) =>
          v.parent_name.toLowerCase().includes(searchParam) ||
          v.child_name.toLowerCase().includes(searchParam) ||
          v.whatsapp_number.toLowerCase().includes(searchParam) ||
          v.admission_class.toLowerCase().includes(searchParam),
      );
    }

    const staffIds = [
      ...new Set(
        visits
          .map((v) => v.assigned_staff_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const contactIds = [...new Set(visits.map((v) => v.contact_id))];

    const [{ data: staffProfiles }, { data: contacts }] = await Promise.all([
      staffIds.length > 0
        ? supabase
            .from('profiles')
            .select('user_id, full_name, email')
            .eq('account_id', accountId)
            .in('user_id', staffIds)
        : Promise.resolve({ data: [] }),
      contactIds.length > 0
        ? supabase
            .from('contacts')
            .select('id, name, phone, email')
            .eq('account_id', accountId)
            .in('id', contactIds)
        : Promise.resolve({ data: [] }),
    ]);

    const staffByUserId = new Map(
      (staffProfiles ?? []).map((p) => [p.user_id, p]),
    );
    const contactsById = new Map((contacts ?? []).map((c) => [c.id, c]));

    const enriched = visits.map((v) => ({
      ...v,
      assigned_staff: v.assigned_staff_id
        ? (staffByUserId.get(v.assigned_staff_id) ?? null)
        : null,
      contact: contactsById.get(v.contact_id) ?? null,
    }));

    return NextResponse.json({ visits: enriched, stats });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/school-visits (agent+)
 *
 * Creates a school visit request linked to an existing or newly created
 * CRM contact & conversation, preventing duplicate active bookings.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const limit = checkRateLimit(`school-visits:${userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);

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

    const parentName =
      typeof body.parent_name === 'string' ? body.parent_name : '';
    const whatsappNumber =
      typeof body.whatsapp_number === 'string' ? body.whatsapp_number : '';
    const childName =
      typeof body.child_name === 'string' ? body.child_name : '';
    const admissionClass =
      typeof body.admission_class === 'string' ? body.admission_class : '';
    const preferredDate =
      typeof body.preferred_date === 'string' ? body.preferred_date : '';
    const preferredTime =
      typeof body.preferred_time === 'string' ? body.preferred_time : '';
    const contactId =
      typeof body.contact_id === 'string' && body.contact_id.trim()
        ? body.contact_id.trim()
        : null;
    const conversationId =
      typeof body.conversation_id === 'string' && body.conversation_id.trim()
        ? body.conversation_id.trim()
        : null;
    const assignedStaffId =
      typeof body.assigned_staff_id === 'string' &&
      body.assigned_staff_id.trim()
        ? body.assigned_staff_id.trim()
        : null;
    const notes = typeof body.notes === 'string' ? body.notes : null;

    const rawSource =
      typeof body.enquiry_source === 'string' ? body.enquiry_source.trim() : '';
    const enquirySource: SchoolVisitEnquirySource = VALID_ENQUIRY_SOURCES.includes(
      rawSource as SchoolVisitEnquirySource,
    )
      ? (rawSource as SchoolVisitEnquirySource)
      : 'manual';

    if (!whatsappNumber.trim() && !contactId) {
      return NextResponse.json(
        { error: 'WhatsApp number or CRM contact is required.' },
        { status: 400 },
      );
    }

    if (assignedStaffId) {
      const { data: member } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', assignedStaffId)
        .maybeSingle();
      if (!member) {
        return NextResponse.json(
          { error: 'Assigned staff member must belong to this workspace.' },
          { status: 400 },
        );
      }
    }

    const result = await createSchoolVisitBooking(supabaseAdmin(), {
      accountId,
      actorUserId: userId,
      actorType: 'staff',
      contactId,
      conversationId,
      parentName,
      whatsappNumber,
      childName,
      admissionClass,
      preferredDate,
      preferredTime,
      enquirySource,
      assignedStaffId,
      notes,
    });

    if (result.duplicate) {
      return NextResponse.json(
        {
          error:
            'An active visit request already exists for this parent. Please reschedule or update the existing booking.',
          booking: result.booking,
        },
        { status: 409 },
      );
    }

    if (!result.booking) {
      return NextResponse.json(
        { error: result.error ?? 'Failed to create school visit.' },
        { status: 400 },
      );
    }

    return NextResponse.json({ booking: result.booking }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
