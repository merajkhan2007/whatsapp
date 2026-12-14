"use client";

import { useAuth } from "@/hooks/use-auth";
import {
  canAddNotes,
  canAssignConversations,
  canDeleteAccount,
  canDeleteRecords,
  canEditLeads,
  canEditSettings,
  canExportData,
  canManageFollowUps,
  canManageMembers,
  canSendMessages,
  canTakeOverAi,
  canTransferOwnership,
  canUpdateSchoolVisits,
  canViewAuditLogs,
  canViewOnly,
  canViewReports,
} from "@/lib/auth/roles";

export type CanAction =
  | "manage-members"
  | "edit-settings"
  | "view-audit-logs"
  | "assign-conversations"
  | "delete-records"
  | "export-data"
  | "send-messages"
  | "take-over-ai"
  | "edit-leads"
  | "add-notes"
  | "manage-followups"
  | "update-school-visits"
  | "view-reports"
  | "view-only"
  | "delete-account"
  | "transfer-ownership";

export function useCan(action: CanAction): boolean {
  const { profileLoading, accountRole } = useAuth();
  if (profileLoading || !accountRole) return false;

  switch (action) {
    case "manage-members":
      return canManageMembers(accountRole);
    case "edit-settings":
      return canEditSettings(accountRole);
    case "view-audit-logs":
      return canViewAuditLogs(accountRole);
    case "assign-conversations":
      return canAssignConversations(accountRole);
    case "delete-records":
      return canDeleteRecords(accountRole);
    case "export-data":
      return canExportData(accountRole);
    case "send-messages":
      return canSendMessages(accountRole);
    case "take-over-ai":
      return canTakeOverAi(accountRole);
    case "edit-leads":
      return canEditLeads(accountRole);
    case "add-notes":
      return canAddNotes(accountRole);
    case "manage-followups":
      return canManageFollowUps(accountRole);
    case "update-school-visits":
      return canUpdateSchoolVisits(accountRole);
    case "view-reports":
      return canViewReports(accountRole);
    case "view-only":
      return canViewOnly(accountRole);
    case "delete-account":
      return canDeleteAccount(accountRole);
    case "transfer-ownership":
      return canTransferOwnership(accountRole);
    default: {
      const _exhaustive: never = action;
      throw new Error(`Unknown CanAction: ${String(_exhaustive)}`);
    }
  }
}
