import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { fetchAllPages } from '@/lib/supabase/paged-query';
import {
  filterRetargetRecipients,
  isRetargetSegment,
} from '@/lib/broadcast-retarget';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import type { BroadcastRecipient } from '@/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/whatsapp/broadcast/[id]/retarget?segment=read_no_reply  (agent+)
 *
 * Returns the deduplicated contacts from an existing broadcast whose
 * delivery status matches `segment`, ready to feed the New Broadcast wizard.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');

    const limit = checkRateLimit(`broadcast-retarget:${userId}`, RATE_LIMITS.broadcast);
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Invalid broadcast id' }, { status: 400 });
    }

    const url = new URL(request.url);
    const segment = url.searchParams.get('segment');
    if (!isRetargetSegment(segment)) {
      return NextResponse.json(
        {
          error:
            'segment must be one of read_no_reply, not_read, replied, delivered_or_read, failed',
        },
        { status: 400 },
      );
    }

    const { data: broadcast, error: bcError } = await supabase
      .from('broadcasts')
      .select('id, name, template_name')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();

    if (bcError) {
      return NextResponse.json({ error: 'Failed to load broadcast' }, { status: 500 });
    }
    if (!broadcast) {
      return NextResponse.json({ error: 'Broadcast not found' }, { status: 404 });
    }

    const recipients = await fetchAllPages<BroadcastRecipient>((from, to) =>
      supabase
        .from('broadcast_recipients')
        .select('*, contact:contacts(*)')
        .eq('broadcast_id', id)
        .order('id')
        .range(from, to),
    );

    const contacts = filterRetargetRecipients(recipients, segment);

    return NextResponse.json({
      broadcast,
      segment,
      contacts,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
