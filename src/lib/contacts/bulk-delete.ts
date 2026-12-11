import type { SupabaseClient } from '@supabase/supabase-js';
import {
  contactSearchFilter,
  contactSearchPattern,
} from '@/lib/contacts/search-filter';

export const DELETE_BATCH_SIZE = 200;

export interface DeleteAllMatchingContactsParams {
  supabase: SupabaseClient;
  accountId: string;
  search: string;
  selectedTagIds: string[];
  batchSize?: number;
}

export interface DeleteContactsResult {
  error: { message: string } | null;
}

/**
 * Deletes every contact in `accountId` that matches the active search
 * and tag filters across all pages.
 */
export async function deleteAllMatchingContacts({
  supabase,
  accountId,
  search,
  selectedTagIds,
  batchSize = DELETE_BATCH_SIZE,
}: DeleteAllMatchingContactsParams): Promise<DeleteContactsResult> {
  const term = search.trim();

  if (selectedTagIds.length === 0) {
    let query = supabase
      .from('contacts')
      .delete()
      .eq('account_id', accountId);

    const searchFilter = contactSearchFilter(term, { includeEmail: true });
    if (searchFilter) query = query.or(searchFilter);

    const { error } = await query;
    return { error: error ?? null };
  }

  // Tag filters span a join on contact_tags, so batch via the existing
  // RPC from offset 0 until no matching rows remain.
  const pattern = contactSearchPattern(term);
  while (true) {
    const { data, error: fetchError } = await supabase.rpc(
      'filter_contacts_by_tags',
      {
        p_tag_ids: selectedTagIds,
        p_search: pattern,
        p_limit: batchSize,
        p_offset: 0,
      }
    );
    if (fetchError) return { error: fetchError };

    const batchIds = ((data ?? []) as { contact: { id: string } }[]).map(
      (row) => row.contact.id
    );
    if (batchIds.length === 0) return { error: null };

    const { data: deletedRows, error: deleteError } = await supabase
      .from('contacts')
      .delete()
      .eq('account_id', accountId)
      .in('id', batchIds)
      .select('id');

    if (deleteError) return { error: deleteError };
    if (!deletedRows || deletedRows.length === 0) {
      return { error: { message: 'Failed to delete matching contacts' } };
    }
    if (batchIds.length < batchSize) return { error: null };
  }
}
