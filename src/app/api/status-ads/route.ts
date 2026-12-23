import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';

/**
 * GET /api/status-ads (OWNER-only)
 *
 * Returns Meta / WhatsApp Status Ad attribution stats and recent referred leads.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('owner');

    const { data: referrals, error } = await supabase
      .from('ad_referrals')
      .select(
        'id, account_id, contact_id, conversation_id, message_id, source_type, source_id, source_url, headline, body, media_type, ctwa_clid, created_at, contact:contacts(id, name, phone)',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      console.error('[GET /api/status-ads] fetch error:', error);
      return NextResponse.json(
        { error: 'Failed to load Status Ad referrals' },
        { status: 500 },
      );
    }

    const rows = referrals ?? [];
    const uniqueCampaigns = new Set<string>();
    for (const r of rows) {
      const key = (r.source_id as string | null) || (r.headline as string | null);
      if (key) uniqueCampaigns.add(key);
    }

    return NextResponse.json({
      stats: {
        totalLeads: rows.length,
        uniqueAds: uniqueCampaigns.size,
        latestAt: rows[0]?.created_at ?? null,
      },
      referrals: rows,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
