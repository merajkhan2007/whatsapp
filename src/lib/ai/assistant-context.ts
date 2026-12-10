import type { SupabaseClient } from '@supabase/supabase-js';

export interface CrmSnapshot {
  totalContacts: number;
  tags: Array<{ name: string }>;
  recentBroadcasts: Array<{
    id: string;
    name: string;
    template_name: string;
    status: string;
    total_recipients: number;
    sent_count: number;
    delivered_count: number;
    read_count: number;
    replied_count: number;
    failed_count: number;
    created_at: string;
  }>;
  templates: Array<{
    name: string;
    category: string;
    language: string | null;
    status: string | null;
  }>;
  matchingContacts: Array<{
    name: string | null;
    phone: string;
    email: string | null;
    company: string | null;
  }>;
  openDealsSummary: {
    count: number;
    totalValue: number;
  };
}

function extractSearchToken(query: string): string | null {
  const words = query
    .replace(/[^\p{L}\p{N}+\s-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
  const stop = new Set([
    'how',
    'what',
    'which',
    'show',
    'find',
    'list',
    'last',
    'recent',
    'broadcast',
    'broadcasts',
    'campaign',
    'campaigns',
    'template',
    'templates',
    'contact',
    'contacts',
    'approved',
    'status',
    'deals',
    'about',
    'with',
    'from',
    'this',
    'that',
  ]);
  for (const w of words) {
    if (!stop.has(w.toLowerCase())) return w;
  }
  return null;
}

/**
 * Fetch a bounded, account-scoped CRM snapshot so the in-app AI Assistant
 * can answer questions about contacts, broadcasts, templates, tags, and deals
 * using real workspace metrics.
 */
export async function buildCrmAssistantSnapshot(
  supabase: SupabaseClient,
  accountId: string,
  userQuery: string,
): Promise<CrmSnapshot> {
  const token = extractSearchToken(userQuery);

  const [
    contactsCountRes,
    tagsRes,
    broadcastsRes,
    templatesRes,
    dealsRes,
    matchingContactsRes,
  ] = await Promise.all([
    supabase
      .from('contacts')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId),
    supabase
      .from('tags')
      .select('name')
      .eq('account_id', accountId)
      .order('name')
      .limit(30),
    supabase
      .from('broadcasts')
      .select(
        'id, name, template_name, status, total_recipients, sent_count, delivered_count, read_count, replied_count, failed_count, created_at',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('message_templates')
      .select('name, category, language, status')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(25),
    supabase
      .from('deals')
      .select('value, status')
      .eq('account_id', accountId)
      .eq('status', 'open')
      .limit(200),
    token
      ? supabase
          .from('contacts')
          .select('name, phone, email, company')
          .eq('account_id', accountId)
          .or(
            `name.ilike.%${token}%,phone.ilike.%${token}%,company.ilike.%${token}%,email.ilike.%${token}%`,
          )
          .limit(10)
      : supabase
          .from('contacts')
          .select('name, phone, email, company')
          .eq('account_id', accountId)
          .order('created_at', { ascending: false })
          .limit(5),
  ]);

  const openDeals = dealsRes.data ?? [];
  const totalValue = openDeals.reduce(
    (sum, d) => sum + (typeof d.value === 'number' ? d.value : 0),
    0,
  );

  return {
    totalContacts: contactsCountRes.count ?? 0,
    tags: tagsRes.data ?? [],
    recentBroadcasts: broadcastsRes.data ?? [],
    templates: templatesRes.data ?? [],
    matchingContacts: matchingContactsRes.data ?? [],
    openDealsSummary: {
      count: openDeals.length,
      totalValue,
    },
  };
}

export function formatCrmSnapshotForPrompt(snapshot: CrmSnapshot): string {
  const lines: string[] = [
    `Total contacts: ${snapshot.totalContacts}`,
    `Open deals: ${snapshot.openDealsSummary.count} (total value: ${snapshot.openDealsSummary.totalValue})`,
    `Tags (${snapshot.tags.length}): ${snapshot.tags.map((t) => t.name).join(', ') || 'none'}`,
  ];

  lines.push(
    'Templates:',
    snapshot.templates.length > 0
      ? snapshot.templates
          .map(
            (t) =>
              `- ${t.name} [${t.category}, ${t.language ?? 'en_US'}, status=${t.status ?? 'UNKNOWN'}]`,
          )
          .join('\n')
      : '- none',
  );

  lines.push(
    'Recent broadcasts:',
    snapshot.recentBroadcasts.length > 0
      ? snapshot.recentBroadcasts
          .map(
            (b) =>
              `- "${b.name}" (template=${b.template_name}, status=${b.status}, total=${b.total_recipients}, sent=${b.sent_count}, delivered=${b.delivered_count}, read=${b.read_count}, replied=${b.replied_count}, failed=${b.failed_count}, date=${b.created_at.slice(0, 10)})`,
          )
          .join('\n')
      : '- none',
  );

  lines.push(
    'Relevant/recent contacts:',
    snapshot.matchingContacts.length > 0
      ? snapshot.matchingContacts
          .map(
            (c) =>
              `- ${c.name ?? 'Unnamed'} (${c.phone})${c.company ? ` · ${c.company}` : ''}${c.email ? ` · ${c.email}` : ''}`,
          )
          .join('\n')
      : '- none',
  );

  return lines.join('\n');
}
