import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const h = vi.hoisted(() => ({
  engineSendText: vi.fn(),
  findExistingContact: vi.fn(),
}));

vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: h.engineSendText,
}));

vi.mock('@/lib/contacts/dedupe', () => ({
  findExistingContact: h.findExistingContact,
  isExactMatch: () => true,
  isUniqueViolation: (err: { code?: string } | null) => err?.code === '23505',
}));

import {
  createSchoolVisitBooking,
  updateSchoolVisit,
} from './booking';

beforeEach(() => {
  vi.clearAllMocks();
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'wamid.out-1' });
  h.findExistingContact.mockResolvedValue(null);
});

describe('createSchoolVisitBooking', () => {
  it('creates booking linked to CRM contact/conversation, writes audit log, and notifies staff', async () => {
    const auditInserts: unknown[] = [];
    const notificationInserts: unknown[] = [];
    const contactUpdates: unknown[] = [];

    const db = {
      from: (table: string) => {
        if (table === 'contacts') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: 'c-1', name: null, phone: '+919876543210' },
                    error: null,
                  }),
                }),
              }),
            }),
            update: (patch: unknown) => {
              contactUpdates.push(patch);
              return {
                eq: () => ({
                  eq: async () => ({ error: null }),
                }),
              };
            },
          };
        }
        if (table === 'conversations') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: 'conv-1' },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'school_visit_requests') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  in: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({ data: null, error: null }),
                    }),
                  }),
                }),
              }),
            }),
            insert: (row: Record<string, unknown>) => ({
              select: () => ({
                single: async () => ({
                  data: { id: 'visit-1', ...row },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'school_visit_audit_logs') {
          return {
            insert: async (row: unknown) => {
              auditInserts.push(row);
              return { error: null };
            },
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [
                    { user_id: 'staff-1', account_role: 'owner' },
                    { user_id: 'staff-2', account_role: 'agent' },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'notifications') {
          return {
            insert: async (rows: unknown[]) => {
              notificationInserts.push(...rows);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient;

    const res = await createSchoolVisitBooking(db, {
      accountId: 'acc-1',
      actorUserId: 'staff-1',
      actorType: 'ai',
      contactId: 'c-1',
      conversationId: 'conv-1',
      parentName: 'Ramesh Verma',
      whatsappNumber: '+919876543210',
      childName: 'Diya Verma',
      admissionClass: 'Class I',
      preferredDate: '2026-12-20',
      preferredTime: '10:30 AM',
      enquirySource: 'whatsapp_ai',
    });

    expect(res.created).toBe(true);
    expect(res.duplicate).toBe(false);
    expect(res.booking?.id).toBe('visit-1');
    expect(contactUpdates).toEqual([{ name: 'Ramesh Verma' }]);
    expect(auditInserts).toHaveLength(1);
    expect(notificationInserts).toHaveLength(2);
  });

  it('prevents duplicate active bookings for the same contact', async () => {
    const insertSpy = vi.fn();

    const db = {
      from: (table: string) => {
        if (table === 'contacts') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: 'c-1', name: 'Ramesh', phone: '+919876543210' },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'conversations') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { id: 'conv-1' }, error: null }),
                }),
              }),
            }),
          };
        }
        if (table === 'school_visit_requests') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  in: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: {
                          id: 'existing-visit',
                          status: 'pending_confirmation',
                          preferred_date: '2026-12-20',
                          preferred_time: '10:30 AM',
                        },
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }),
            insert: insertSpy,
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient;

    const res = await createSchoolVisitBooking(db, {
      accountId: 'acc-1',
      actorUserId: 'staff-1',
      actorType: 'ai',
      contactId: 'c-1',
      conversationId: 'conv-1',
      parentName: 'Ramesh Verma',
      whatsappNumber: '+919876543210',
      childName: 'Diya Verma',
      admissionClass: 'Class I',
      preferredDate: '2026-12-21',
      preferredTime: '11:00 AM',
      enquirySource: 'whatsapp_ai',
    });

    expect(res.created).toBe(false);
    expect(res.duplicate).toBe(true);
    expect(res.booking?.id).toBe('existing-visit');
    expect(insertSpy).not.toHaveBeenCalled();
  });
});

describe('updateSchoolVisit', () => {
  it('confirms a visit, logs audit history, and sends a WhatsApp confirmation', async () => {
    const auditLogs: unknown[] = [];
    const currentRow = {
      id: 'visit-1',
      account_id: 'acc-1',
      contact_id: 'c-1',
      conversation_id: 'conv-1',
      parent_name: 'Ramesh Verma',
      whatsapp_number: '+919876543210',
      child_name: 'Diya Verma',
      admission_class: 'Class I',
      preferred_date: '2026-12-20',
      preferred_time: '10:30 AM',
      status: 'pending_confirmation',
    };

    const db = {
      from: (table: string) => {
        if (table === 'school_visit_requests') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: currentRow, error: null }),
                }),
              }),
            }),
            update: (patch: Record<string, unknown>) => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    single: async () => ({
                      data: { ...currentRow, ...patch },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'school_visit_audit_logs') {
          return {
            insert: async (row: unknown) => {
              auditLogs.push(row);
              return { error: null };
            },
          };
        }
        if (table === 'accounts') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { name: 'Sri Sri Academy - Siliguri' },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient;

    const res = await updateSchoolVisit(db, {
      accountId: 'acc-1',
      visitId: 'visit-1',
      actorUserId: 'staff-1',
      action: 'confirm',
    });

    expect(res.booking?.status).toBe('confirmed');
    expect(res.whatsappSent).toBe(true);
    expect(auditLogs).toHaveLength(1);
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-1',
        contactId: 'c-1',
        text: expect.stringContaining('CONFIRMED'),
      }),
    );
  });
});
