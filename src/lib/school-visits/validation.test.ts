import { describe, expect, it } from 'vitest';
import {
  buildParentNotificationMessage,
  computeVisitStats,
  isValidStatusTransition,
  normalizeVisitDate,
  normalizeVisitTime,
} from './validation';

describe('school-visits validation', () => {
  it('validates real calendar dates and rejects invalid ones', () => {
    expect(normalizeVisitDate('2026-12-20')).toBe('2026-12-20');
    expect(normalizeVisitDate('2026-02-30')).toBeNull();
    expect(normalizeVisitDate('12/20/2026')).toBeNull();
    expect(normalizeVisitDate('')).toBeNull();
  });

  it('normalizes visit time strings', () => {
    expect(normalizeVisitTime('  10:30   AM ')).toBe('10:30 AM');
    expect(normalizeVisitTime('   ')).toBeNull();
  });

  it('computes dashboard statistics accurately', () => {
    const stats = computeVisitStats([
      { status: 'pending_confirmation' },
      { status: 'confirmed' },
      { status: 'confirmed' },
      { status: 'rescheduled' },
      { status: 'completed' },
      { status: 'cancelled' },
    ]);
    expect(stats).toEqual({
      total: 6,
      pending_confirmation: 1,
      confirmed: 2,
      rescheduled: 1,
      completed: 1,
      cancelled: 1,
    });
  });

  it('enforces valid status transitions', () => {
    expect(isValidStatusTransition('pending_confirmation', 'confirm')).toBe(true);
    expect(isValidStatusTransition('rescheduled', 'confirm')).toBe(true);
    expect(isValidStatusTransition('completed', 'confirm')).toBe(false);
    expect(isValidStatusTransition('completed', 'reschedule')).toBe(false);
    expect(isValidStatusTransition('cancelled', 'cancel')).toBe(false);
    expect(isValidStatusTransition('confirmed', 'complete')).toBe(true);
  });

  it('formats parent WhatsApp notification messages for confirm, reschedule, and cancel', () => {
    const confirmMsg = buildParentNotificationMessage({
      action: 'confirm',
      parentName: 'Anita Sharma',
      childName: 'Aarav',
      admissionClass: 'Nursery',
      preferredDate: '2026-12-20',
      preferredTime: '10:30 AM',
      schoolName: 'Sri Sri Academy - Siliguri',
    });
    expect(confirmMsg).toContain('CONFIRMED');
    expect(confirmMsg).toContain('Sri Sri Academy - Siliguri');
    expect(confirmMsg).toContain('Aarav');
    expect(confirmMsg).toContain('10:30 AM');

    const reschedMsg = buildParentNotificationMessage({
      action: 'reschedule',
      parentName: 'Anita Sharma',
      childName: 'Aarav',
      admissionClass: 'Nursery',
      preferredDate: '2026-12-22',
      preferredTime: '11:30 AM',
      reason: 'Principal availability',
    });
    expect(reschedMsg).toContain('RESCHEDULED');
    expect(reschedMsg).toContain('Reason: Principal availability');

    const cancelMsg = buildParentNotificationMessage({
      action: 'cancel',
      parentName: 'Anita Sharma',
      childName: 'Aarav',
      admissionClass: 'Nursery',
      preferredDate: '2026-12-22',
      preferredTime: '11:30 AM',
      reason: 'School holiday',
    });
    expect(cancelMsg).toContain('CANCELLED');
    expect(cancelMsg).toContain('Reason: School holiday');
  });
});
