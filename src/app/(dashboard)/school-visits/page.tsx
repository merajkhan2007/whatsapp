'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import {
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';

import type {
  AccountMember,
  SchoolVisitAuditLog,
  SchoolVisitRequest,
  SchoolVisitStats,
  SchoolVisitStatus,
} from '@/types';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';
import { formatVisitDateLabel } from '@/lib/school-visits/validation';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';

const STATUS_BADGE_CLASSES: Record<SchoolVisitStatus, string> = {
  pending_confirmation:
    'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300',
  confirmed:
    'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300',
  rescheduled:
    'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-300',
  completed:
    'border-primary/30 bg-primary/10 text-primary',
  cancelled:
    'border-destructive/30 bg-destructive/10 text-destructive',
};

const EMPTY_STATS: SchoolVisitStats = {
  total: 0,
  pending_confirmation: 0,
  confirmed: 0,
  rescheduled: 0,
  completed: 0,
  cancelled: 0,
};

export default function SchoolVisitsPage() {
  const t = useTranslations('SchoolVisits');
  const tGate = useTranslations('GatedButton');
  const locale = useLocale();
  const router = useRouter();
  const { accountId } = useAuth();
  const canManage = useCan('send-messages');

  const [visits, setVisits] = useState<SchoolVisitRequest[]>([]);
  const [stats, setStats] = useState<SchoolVisitStats>(EMPTY_STATS);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');

  // Schedule dialog
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [schedParentName, setSchedParentName] = useState('');
  const [schedPhone, setSchedPhone] = useState('');
  const [schedChildName, setSchedChildName] = useState('');
  const [schedClass, setSchedClass] = useState('');
  const [schedDate, setSchedDate] = useState('');
  const [schedTime, setSchedTime] = useState('10:30 AM');
  const [schedStaffId, setSchedStaffId] = useState('unassigned');
  const [schedNotes, setSchedNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Reschedule / Cancel dialogs
  const [rescheduleTarget, setRescheduleTarget] =
    useState<SchoolVisitRequest | null>(null);
  const [reschedDate, setReschedDate] = useState('');
  const [reschedTime, setReschedTime] = useState('');
  const [reschedReason, setReschedReason] = useState('');

  const [cancelTarget, setCancelTarget] = useState<SchoolVisitRequest | null>(
    null,
  );
  const [cancelReason, setCancelReason] = useState('');

  // Details + audit history dialog
  const [detailsVisit, setDetailsVisit] = useState<SchoolVisitRequest | null>(
    null,
  );
  const [auditLogs, setAuditLogs] = useState<SchoolVisitAuditLog[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);

  const loadVisits = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (dateFilter) qs.set('date', dateFilter);
      if (staffFilter !== 'all') qs.set('assigned_staff_id', staffFilter);
      if (search.trim()) qs.set('search', search.trim());

      const res = await fetch(`/api/school-visits?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.error ?? t('toasts.loadFailed'));
        return;
      }
      setVisits(json.visits ?? []);
      setStats(json.stats ?? EMPTY_STATS);
    } catch {
      toast.error(t('toasts.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, dateFilter, staffFilter, search, t]);

  useEffect(() => {
    void loadVisits();
  }, [loadVisits]);

  useEffect(() => {
    if (!accountId) return;
    void fetchAccountMembers().then(setMembers);
  }, [accountId]);

  const openDetails = async (visit: SchoolVisitRequest) => {
    setDetailsVisit(visit);
    setAuditLogs([]);
    setDetailsLoading(true);
    try {
      const res = await fetch(`/api/school-visits/${visit.id}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.error ?? t('toasts.detailsFailed'));
        return;
      }
      if (json.visit) setDetailsVisit(json.visit);
      setAuditLogs(json.auditLogs ?? []);
    } catch {
      toast.error(t('toasts.detailsFailed'));
    } finally {
      setDetailsLoading(false);
    }
  };

  const runAction = async (
    visitId: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/school-visits/${visitId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.error ?? t('toasts.actionFailed'));
        return false;
      }

      const action = payload.action;
      if (action === 'confirm') {
        toast.success(
          json.whatsappSent
            ? t('toasts.confirmedWithWa')
            : t('toasts.confirmedNoWa', {
                reason: json.whatsappError || 'unavailable',
              }),
        );
      } else if (action === 'reschedule') {
        toast.success(
          json.whatsappSent
            ? t('toasts.rescheduledWithWa')
            : t('toasts.rescheduledNoWa', {
                reason: json.whatsappError || 'unavailable',
              }),
        );
      } else if (action === 'cancel') {
        toast.success(
          json.whatsappSent
            ? t('toasts.cancelledWithWa')
            : t('toasts.cancelledNoWa', {
                reason: json.whatsappError || 'unavailable',
              }),
        );
      } else if (action === 'complete') {
        toast.success(t('toasts.completed'));
      } else if (action === 'assign') {
        toast.success(t('toasts.assigned'));
      }

      await loadVisits();
      if (detailsVisit?.id === visitId) {
        await openDetails(json.booking ?? detailsVisit);
      }
      return true;
    } catch {
      toast.error(t('toasts.actionFailed'));
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch('/api/school-visits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parent_name: schedParentName,
          whatsapp_number: schedPhone,
          child_name: schedChildName,
          admission_class: schedClass,
          preferred_date: schedDate,
          preferred_time: schedTime,
          assigned_staff_id:
            schedStaffId === 'unassigned' ? null : schedStaffId,
          notes: schedNotes || null,
          enquiry_source: 'manual',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.error ?? t('toasts.createFailed'));
        return;
      }
      toast.success(t('toasts.created'));
      setScheduleOpen(false);
      setSchedParentName('');
      setSchedPhone('');
      setSchedChildName('');
      setSchedClass('');
      setSchedDate('');
      setSchedTime('10:30 AM');
      setSchedStaffId('unassigned');
      setSchedNotes('');
      await loadVisits();
    } catch {
      toast.error(t('toasts.createFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const hasFilters =
    search.trim().length > 0 ||
    dateFilter.length > 0 ||
    statusFilter !== 'all' ||
    staffFilter !== 'all';

  const getStaffDisplayLabel = (
    userId: string,
    fallback?: { full_name: string | null; email: string } | null,
  ) => {
    const matched = members.find((m) => m.user_id === userId);
    if (matched) return memberLabel(matched);
    return fallback?.full_name?.trim() || fallback?.email || userId;
  };

  const selectedStaffFilterLabel =
    staffFilter === 'all'
      ? t('filters.allStaff')
      : staffFilter === 'unassigned'
        ? t('filters.unassigned')
        : getStaffDisplayLabel(staffFilter);

  const openWhatsApp = (visit: SchoolVisitRequest) => {
    if (visit.conversation_id) {
      router.push(`/inbox?c=${visit.conversation_id}`);
    } else {
      router.push('/inbox');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <GatedButton
          canAct={canManage}
          gateReason={tGate('reasons.manageVisits')}
          onClick={() => setScheduleOpen(true)}
          className="bg-primary text-primary-foreground hover:bg-primary/90 self-start sm:self-auto"
        >
          <Plus className="size-4" />
          {t('scheduleBtn')}
        </GatedButton>
      </div>

      {/* Dashboard statistics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard
          label={t('stats.total')}
          value={stats.total}
          icon={Calendar}
          active={statusFilter === 'all'}
          onClick={() => setStatusFilter('all')}
        />
        <StatCard
          label={t('stats.pending')}
          value={stats.pending_confirmation}
          icon={Clock}
          accent="text-amber-500"
          active={statusFilter === 'pending_confirmation'}
          onClick={() =>
            setStatusFilter((prev) =>
              prev === 'pending_confirmation' ? 'all' : 'pending_confirmation',
            )
          }
        />
        <StatCard
          label={t('stats.confirmed')}
          value={stats.confirmed}
          icon={CheckCircle2}
          accent="text-emerald-500"
          active={statusFilter === 'confirmed'}
          onClick={() =>
            setStatusFilter((prev) =>
              prev === 'confirmed' ? 'all' : 'confirmed',
            )
          }
        />
        <StatCard
          label={t('stats.completed')}
          value={stats.completed}
          icon={UserCheck}
          accent="text-primary"
          active={statusFilter === 'completed'}
          onClick={() =>
            setStatusFilter((prev) =>
              prev === 'completed' ? 'all' : 'completed',
            )
          }
        />
        <StatCard
          label={t('stats.cancelled')}
          value={stats.cancelled}
          icon={XCircle}
          accent="text-destructive"
          active={statusFilter === 'cancelled'}
          onClick={() =>
            setStatusFilter((prev) =>
              prev === 'cancelled' ? 'all' : 'cancelled',
            )
          }
        />
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('filters.searchPlaceholder')}
            className="bg-card pl-8"
          />
        </div>

        <Input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          aria-label={t('columns.preferredDate')}
          className="w-full bg-card sm:w-44"
        />

        <Select
          value={statusFilter}
          onValueChange={(v) => setStatusFilter(v || 'all')}
        >
          <SelectTrigger className="w-full bg-card sm:w-48">
            <SelectValue>
              {statusFilter === 'all'
                ? t('filters.allStatuses')
                : t(`statuses.${statusFilter as SchoolVisitStatus}`)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allStatuses')}</SelectItem>
            <SelectItem value="pending_confirmation">
              {t('statuses.pending_confirmation')}
            </SelectItem>
            <SelectItem value="confirmed">{t('statuses.confirmed')}</SelectItem>
            <SelectItem value="rescheduled">
              {t('statuses.rescheduled')}
            </SelectItem>
            <SelectItem value="completed">{t('statuses.completed')}</SelectItem>
            <SelectItem value="cancelled">{t('statuses.cancelled')}</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={staffFilter}
          onValueChange={(v) => setStaffFilter(v || 'all')}
        >
          <SelectTrigger className="w-full bg-card sm:w-48">
            <SelectValue>{selectedStaffFilterLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allStaff')}</SelectItem>
            <SelectItem value="unassigned">{t('filters.unassigned')}</SelectItem>
            {members.map((m) => (
              <SelectItem key={m.user_id} value={m.user_id}>
                {memberLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch('');
              setDateFilter('');
              setStatusFilter('all');
              setStaffFilter('all');
            }}
            className="text-muted-foreground hover:text-foreground self-start sm:self-auto"
          >
            <X className="size-4" />
            {t('filters.clear')}
          </Button>
        )}
      </div>

      {/* Visit request table */}
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead>{t('columns.parentName')}</TableHead>
              <TableHead>{t('columns.whatsappNumber')}</TableHead>
              <TableHead>{t('columns.childName')}</TableHead>
              <TableHead>{t('columns.admissionClass')}</TableHead>
              <TableHead>{t('columns.preferredDate')}</TableHead>
              <TableHead>{t('columns.preferredTime')}</TableHead>
              <TableHead>{t('columns.enquirySource')}</TableHead>
              <TableHead>{t('columns.bookingStatus')}</TableHead>
              <TableHead>{t('columns.assignedStaff')}</TableHead>
              <TableHead className="w-16 text-right">
                {t('columns.actions')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={10} className="py-12 text-center">
                  <div className="flex flex-col items-center gap-2">
                    <Loader2 className="size-6 animate-spin text-primary" />
                    <p className="text-sm text-muted-foreground">
                      {t('loading')}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : visits.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="py-12 text-center">
                  <div className="flex flex-col items-center gap-2">
                    <Calendar className="size-8 text-muted-foreground" />
                    <p className="text-sm font-medium text-foreground">
                      {t('emptyTitle')}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t('emptyHint')}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              visits.map((visit) => {
                const staffName = visit.assigned_staff
                  ? visit.assigned_staff.full_name?.trim() ||
                    visit.assigned_staff.email
                  : null;
                return (
                  <TableRow
                    key={visit.id}
                    className="cursor-pointer border-border hover:bg-muted/40"
                    onClick={() => void openDetails(visit)}
                  >
                    <TableCell className="font-medium text-foreground">
                      {visit.parent_name}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {visit.whatsapp_number}
                    </TableCell>
                    <TableCell className="text-foreground">
                      {visit.child_name}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {visit.admission_class}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-foreground">
                      {formatVisitDateLabel(visit.preferred_date)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {visit.preferred_time}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-[11px]">
                        {t(`sources.${visit.enquiry_source}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[11px] whitespace-nowrap',
                          STATUS_BADGE_CLASSES[visit.status],
                        )}
                      >
                        {t(`statuses.${visit.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {staffName ?? (
                        <span className="italic text-muted-foreground/70">
                          {t('filters.unassigned')}
                        </span>
                      )}
                    </TableCell>
                    <TableCell
                      className="text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t('columns.actions')}
                            />
                          }
                        >
                          <MoreHorizontal className="size-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() => void openDetails(visit)}
                          >
                            <Eye className="size-4" />
                            {t('actions.viewDetails')}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => openWhatsApp(visit)}
                          >
                            <MessageSquare className="size-4" />
                            {t('actions.openConversation')}
                          </DropdownMenuItem>

                          {canManage && (
                            <>
                              <DropdownMenuSeparator />
                              {(visit.status === 'pending_confirmation' ||
                                visit.status === 'rescheduled') && (
                                <DropdownMenuItem
                                  onClick={() =>
                                    void runAction(visit.id, {
                                      action: 'confirm',
                                    })
                                  }
                                >
                                  <CheckCircle2 className="size-4 text-emerald-500" />
                                  {t('actions.confirm')}
                                </DropdownMenuItem>
                              )}
                              {visit.status !== 'completed' && (
                                <DropdownMenuItem
                                  onClick={() => {
                                    setRescheduleTarget(visit);
                                    setReschedDate(visit.preferred_date);
                                    setReschedTime(visit.preferred_time);
                                    setReschedReason('');
                                  }}
                                >
                                  <CalendarClock className="size-4 text-sky-500" />
                                  {t('actions.reschedule')}
                                </DropdownMenuItem>
                              )}
                              {(visit.status === 'pending_confirmation' ||
                                visit.status === 'confirmed' ||
                                visit.status === 'rescheduled') && (
                                <DropdownMenuItem
                                  onClick={() =>
                                    void runAction(visit.id, {
                                      action: 'complete',
                                    })
                                  }
                                >
                                  <UserCheck className="size-4 text-primary" />
                                  {t('actions.complete')}
                                </DropdownMenuItem>
                              )}
                              {visit.status !== 'completed' &&
                                visit.status !== 'cancelled' && (
                                  <DropdownMenuItem
                                    variant="destructive"
                                    onClick={() => {
                                      setCancelTarget(visit);
                                      setCancelReason('');
                                    }}
                                  >
                                    <XCircle className="size-4" />
                                    {t('actions.cancel')}
                                  </DropdownMenuItem>
                                )}
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Schedule Visit Dialog */}
      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('scheduleDialog.title')}</DialogTitle>
            <DialogDescription>{t('scheduleDialog.desc')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateVisit} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sv-parent">
                  {t('scheduleDialog.parentName')}
                </Label>
                <Input
                  id="sv-parent"
                  required
                  value={schedParentName}
                  onChange={(e) => setSchedParentName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-phone">
                  {t('scheduleDialog.whatsappNumber')}
                </Label>
                <Input
                  id="sv-phone"
                  required
                  placeholder="+91..."
                  value={schedPhone}
                  onChange={(e) => setSchedPhone(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sv-child">
                  {t('scheduleDialog.childName')}
                </Label>
                <Input
                  id="sv-child"
                  required
                  value={schedChildName}
                  onChange={(e) => setSchedChildName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-class">
                  {t('scheduleDialog.admissionClass')}
                </Label>
                <Input
                  id="sv-class"
                  required
                  placeholder="Nursery / Class I"
                  value={schedClass}
                  onChange={(e) => setSchedClass(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sv-date">
                  {t('scheduleDialog.preferredDate')}
                </Label>
                <Input
                  id="sv-date"
                  type="date"
                  required
                  value={schedDate}
                  onChange={(e) => setSchedDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sv-time">
                  {t('scheduleDialog.preferredTime')}
                </Label>
                <Input
                  id="sv-time"
                  required
                  placeholder="10:30 AM"
                  value={schedTime}
                  onChange={(e) => setSchedTime(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sv-staff">
                {t('scheduleDialog.assignedStaff')}
              </Label>
              <Select
                value={schedStaffId}
                onValueChange={(v) => setSchedStaffId(v || 'unassigned')}
              >
                <SelectTrigger id="sv-staff" className="w-full">
                  <SelectValue>
                    {schedStaffId === 'unassigned'
                      ? t('filters.unassigned')
                      : getStaffDisplayLabel(schedStaffId)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">
                    {t('filters.unassigned')}
                  </SelectItem>
                  {members.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {memberLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sv-notes">{t('scheduleDialog.notes')}</Label>
              <Textarea
                id="sv-notes"
                rows={2}
                value={schedNotes}
                onChange={(e) => setSchedNotes(e.target.value)}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setScheduleOpen(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting && <Loader2 className="size-4 animate-spin" />}
                {t('scheduleDialog.submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reschedule Dialog */}
      <Dialog
        open={rescheduleTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRescheduleTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('rescheduleDialog.title')}</DialogTitle>
            <DialogDescription>
              {t('rescheduleDialog.desc', {
                parent: rescheduleTarget?.parent_name ?? '',
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="sv-resched-date">
                {t('rescheduleDialog.newDate')}
              </Label>
              <Input
                id="sv-resched-date"
                type="date"
                value={reschedDate}
                onChange={(e) => setReschedDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sv-resched-time">
                {t('rescheduleDialog.newTime')}
              </Label>
              <Input
                id="sv-resched-time"
                value={reschedTime}
                onChange={(e) => setReschedTime(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sv-resched-reason">
                {t('rescheduleDialog.reason')}
              </Label>
              <Textarea
                id="sv-resched-reason"
                rows={2}
                value={reschedReason}
                onChange={(e) => setReschedReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRescheduleTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              disabled={submitting || !reschedDate || !reschedTime.trim()}
              onClick={async () => {
                if (!rescheduleTarget) return;
                const ok = await runAction(rescheduleTarget.id, {
                  action: 'reschedule',
                  preferred_date: reschedDate,
                  preferred_time: reschedTime,
                  reason: reschedReason || null,
                });
                if (ok) setRescheduleTarget(null);
              }}
            >
              {submitting && <Loader2 className="size-4 animate-spin" />}
              {t('rescheduleDialog.submit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel Dialog */}
      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('cancelDialog.title')}</DialogTitle>
            <DialogDescription>
              {t('cancelDialog.desc', {
                parent: cancelTarget?.parent_name ?? '',
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="sv-cancel-reason">{t('cancelDialog.reason')}</Label>
            <Textarea
              id="sv-cancel-reason"
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={submitting}
              onClick={async () => {
                if (!cancelTarget) return;
                const ok = await runAction(cancelTarget.id, {
                  action: 'cancel',
                  reason: cancelReason || null,
                });
                if (ok) setCancelTarget(null);
              }}
            >
              {submitting && <Loader2 className="size-4 animate-spin" />}
              {t('cancelDialog.submit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Visit Details + Audit History Dialog */}
      <Dialog
        open={detailsVisit !== null}
        onOpenChange={(open) => {
          if (!open) setDetailsVisit(null);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span>{t('detailsDialog.title')}</span>
              {detailsVisit && (
                <Badge
                  variant="outline"
                  className={cn(
                    'text-[11px]',
                    STATUS_BADGE_CLASSES[detailsVisit.status],
                  )}
                >
                  {t(`statuses.${detailsVisit.status}`)}
                </Badge>
              )}
            </DialogTitle>
          </DialogHeader>

          {detailsVisit && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('detailsDialog.parentSection')}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {detailsVisit.parent_name}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {detailsVisit.whatsapp_number}
                  </p>
                  <Badge variant="outline" className="mt-1.5 text-[10px]">
                    {t(`sources.${detailsVisit.enquiry_source}`)}
                  </Badge>
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('detailsDialog.childSection')}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {detailsVisit.child_name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {detailsVisit.admission_class}
                  </p>
                  <p className="mt-1 text-xs font-medium text-foreground">
                    {formatVisitDateLabel(detailsVisit.preferred_date)} ·{' '}
                    {detailsVisit.preferred_time}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>{t('detailsDialog.assignedStaff')}</Label>
                <Select
                  value={detailsVisit.assigned_staff_id ?? 'unassigned'}
                  disabled={!canManage || submitting}
                  onValueChange={(v) => {
                    const nextId =
                      !v || v === 'unassigned' ? null : v;
                    void runAction(detailsVisit.id, {
                      action: 'assign',
                      assigned_staff_id: nextId,
                    });
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {detailsVisit.assigned_staff_id
                        ? getStaffDisplayLabel(
                            detailsVisit.assigned_staff_id,
                            detailsVisit.assigned_staff,
                          )
                        : t('filters.unassigned')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">
                      {t('filters.unassigned')}
                    </SelectItem>
                    {members.map((m) => (
                      <SelectItem key={m.user_id} value={m.user_id}>
                        {memberLabel(m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t('detailsDialog.notes')}
                </p>
                <p className="mt-1 text-sm text-foreground">
                  {detailsVisit.notes || (
                    <span className="text-muted-foreground">
                      {t('detailsDialog.noNotes')}
                    </span>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openWhatsApp(detailsVisit)}
                >
                  <MessageSquare className="size-4" />
                  {t('detailsDialog.openWhatsApp')}
                  <ExternalLink className="size-3" />
                </Button>

                {canManage &&
                  (detailsVisit.status === 'pending_confirmation' ||
                    detailsVisit.status === 'rescheduled') && (
                    <Button
                      size="sm"
                      disabled={submitting}
                      onClick={() =>
                        void runAction(detailsVisit.id, { action: 'confirm' })
                      }
                    >
                      <CheckCircle2 className="size-4" />
                      {t('actions.confirm')}
                    </Button>
                  )}

                {canManage && detailsVisit.status !== 'completed' && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => {
                      setRescheduleTarget(detailsVisit);
                      setReschedDate(detailsVisit.preferred_date);
                      setReschedTime(detailsVisit.preferred_time);
                      setReschedReason('');
                    }}
                  >
                    <CalendarClock className="size-4" />
                    {t('actions.reschedule')}
                  </Button>
                )}

                {canManage &&
                  (detailsVisit.status === 'pending_confirmation' ||
                    detailsVisit.status === 'confirmed' ||
                    detailsVisit.status === 'rescheduled') && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={submitting}
                      onClick={() =>
                        void runAction(detailsVisit.id, { action: 'complete' })
                      }
                    >
                      <UserCheck className="size-4" />
                      {t('actions.complete')}
                    </Button>
                  )}

                {canManage &&
                  detailsVisit.status !== 'completed' &&
                  detailsVisit.status !== 'cancelled' && (
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={submitting}
                      onClick={() => {
                        setCancelTarget(detailsVisit);
                        setCancelReason('');
                      }}
                    >
                      <XCircle className="size-4" />
                      {t('actions.cancel')}
                    </Button>
                  )}
              </div>

              <div className="border-t border-border pt-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('detailsDialog.auditHistory')}
                </p>
                {detailsLoading ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                    {t('loading')}
                  </div>
                ) : auditLogs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t('detailsDialog.noAuditLogs')}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {auditLogs.map((log) => (
                      <li
                        key={log.id}
                        className="rounded-md border border-border bg-muted/20 p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium capitalize text-foreground">
                            {log.action} · {log.actor_name ?? log.actor_type}
                          </span>
                          <span className="text-muted-foreground">
                            {new Date(log.created_at).toLocaleString(locale)}
                          </span>
                        </div>
                        <p className="mt-1 text-muted-foreground">
                          {log.from_status
                            ? `${log.from_status} → ${log.to_status}`
                            : log.to_status}
                          {log.new_date &&
                            ` (${log.new_date} ${log.new_time ?? ''})`}
                        </p>
                        {log.note && (
                          <p className="mt-1 text-foreground">{log.note}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDetailsVisit(null)}>
              {t('detailsDialog.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
  accent = 'text-muted-foreground',
  active,
  onClick,
}: {
  label: string;
  value: number;
  icon: typeof Users;
  accent?: string;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <Card
      onClick={onClick}
      className={cn(
        'cursor-pointer transition-colors hover:border-primary/40',
        active && 'border-primary bg-primary/5',
      )}
    >
      <CardContent className="flex items-center justify-between p-4">
        <div className="min-w-0">
          <p className="truncate text-xs text-muted-foreground">{label}</p>
          <p className="mt-1 text-2xl font-bold text-foreground">{value}</p>
        </div>
        <Icon className={cn('size-5 shrink-0', accent)} />
      </CardContent>
    </Card>
  );
}
