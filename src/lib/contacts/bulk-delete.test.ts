import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deleteAllMatchingContacts } from '@/lib/contacts/bulk-delete';

describe('deleteAllMatchingContacts', () => {
  it('deletes all contacts in the account when no filters are active', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const del = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ delete: del }));
    const supabase = { from } as unknown as SupabaseClient;

    const res = await deleteAllMatchingContacts({
      supabase,
      accountId: 'acc-1',
      search: '   ',
      selectedTagIds: [],
    });

    expect(res.error).toBeNull();
    expect(from).toHaveBeenCalledWith('contacts');
    expect(eq).toHaveBeenCalledWith('account_id', 'acc-1');
  });

  it('applies the search filter when search is non-empty without tag filters', async () => {
    const or = vi.fn().mockResolvedValue({ error: null });
    const eq = vi.fn(() => ({ or }));
    const del = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ delete: del }));
    const supabase = { from } as unknown as SupabaseClient;

    const res = await deleteAllMatchingContacts({
      supabase,
      accountId: 'acc-1',
      search: 'alice',
      selectedTagIds: [],
    });

    expect(res.error).toBeNull();
    expect(eq).toHaveBeenCalledWith('account_id', 'acc-1');
    expect(or).toHaveBeenCalledWith(
      'name.ilike.*alice*,email.ilike.*alice*'
    );
  });

  it('batches tag-filtered deletions until no matching contacts remain', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [{ contact: { id: 'c1' } }, { contact: { id: 'c2' } }],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [{ contact: { id: 'c3' } }],
        error: null,
      });

    const deletedBatches: string[][] = [];
    const from = vi.fn(() => ({
      delete: () => ({
        eq: () => ({
          in: (_col: string, ids: string[]) => {
            deletedBatches.push(ids);
            return {
              select: () =>
                Promise.resolve({
                  data: ids.map((id) => ({ id })),
                  error: null,
                }),
            };
          },
        }),
      }),
    }));

    const supabase = { rpc, from } as unknown as SupabaseClient;

    const res = await deleteAllMatchingContacts({
      supabase,
      accountId: 'acc-1',
      search: '',
      selectedTagIds: ['tag-1'],
      batchSize: 2,
    });

    expect(res.error).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(deletedBatches).toEqual([['c1', 'c2'], ['c3']]);
  });

  it('aborts cleanly if RLS prevents deleting fetched tag-filtered rows', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: [{ contact: { id: 'c1' } }],
      error: null,
    });

    const from = vi.fn(() => ({
      delete: () => ({
        eq: () => ({
          in: () => ({
            select: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      }),
    }));

    const supabase = { rpc, from } as unknown as SupabaseClient;

    const res = await deleteAllMatchingContacts({
      supabase,
      accountId: 'acc-1',
      search: '',
      selectedTagIds: ['tag-1'],
    });

    expect(res.error).toEqual({
      message: 'Failed to delete matching contacts',
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
