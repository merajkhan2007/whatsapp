-- ============================================================
-- 062_school_visits.sql — School Visit Management module
--
-- Adds:
--   - `school_visit_requests`: campus visit bookings linked to CRM
--     `contacts` and `conversations`, with a partial unique index
--     preventing duplicate active bookings per contact.
--   - `school_visit_audit_logs`: immutable audit trail of status
--     changes, reschedules, and staff assignments.
--   - `notifications.type` widened to allow `'school_visit_requested'`.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS school_visit_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id           uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id      uuid REFERENCES conversations(id) ON DELETE SET NULL,
  parent_name          text NOT NULL,
  whatsapp_number      text NOT NULL,
  child_name           text NOT NULL,
  admission_class      text NOT NULL,
  preferred_date       date NOT NULL,
  preferred_time       text NOT NULL,
  enquiry_source       text NOT NULL DEFAULT 'whatsapp_ai'
                         CHECK (enquiry_source IN ('whatsapp_ai', 'whatsapp_inbox', 'manual', 'api')),
  status               text NOT NULL DEFAULT 'pending_confirmation'
                         CHECK (status IN ('pending_confirmation', 'confirmed', 'rescheduled', 'completed', 'cancelled')),
  assigned_staff_id    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  notes                text,
  reschedule_reason    text,
  cancellation_reason  text,
  confirmed_at         timestamptz,
  completed_at         timestamptz,
  cancelled_at         timestamptz,
  created_by           uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_school_visit_requests_account_date
  ON school_visit_requests(account_id, preferred_date, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_school_visit_requests_account_status
  ON school_visit_requests(account_id, status);

CREATE INDEX IF NOT EXISTS idx_school_visit_requests_account_staff
  ON school_visit_requests(account_id, assigned_staff_id);

-- Prevent duplicate open bookings for the same parent/contact while
-- allowing a parent to re-book after a past visit completes or cancels.
CREATE UNIQUE INDEX IF NOT EXISTS idx_school_visit_active_per_contact
  ON school_visit_requests(account_id, contact_id)
  WHERE status IN ('pending_confirmation', 'confirmed', 'rescheduled');

DROP TRIGGER IF EXISTS set_updated_at ON school_visit_requests;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON school_visit_requests
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE school_visit_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS school_visit_requests_select ON school_visit_requests;
CREATE POLICY school_visit_requests_select ON school_visit_requests FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS school_visit_requests_insert ON school_visit_requests;
CREATE POLICY school_visit_requests_insert ON school_visit_requests FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS school_visit_requests_update ON school_visit_requests;
CREATE POLICY school_visit_requests_update ON school_visit_requests FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS school_visit_requests_delete ON school_visit_requests;
CREATE POLICY school_visit_requests_delete ON school_visit_requests FOR DELETE
  USING (is_account_member(account_id, 'admin'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_visit_requests TO authenticated, service_role;

-- ============================================================
-- Audit history of visit status changes & assignments
-- ============================================================
CREATE TABLE IF NOT EXISTS school_visit_audit_logs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id        uuid NOT NULL REFERENCES school_visit_requests(id) ON DELETE CASCADE,
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  actor_user_id   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_type      text NOT NULL CHECK (actor_type IN ('staff', 'ai', 'system')),
  action          text NOT NULL,
  from_status     text,
  to_status       text NOT NULL,
  previous_date   date,
  previous_time   text,
  new_date        date,
  new_time        text,
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_school_visit_audit_logs_visit
  ON school_visit_audit_logs(visit_id, created_at DESC);

ALTER TABLE school_visit_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS school_visit_audit_logs_select ON school_visit_audit_logs;
CREATE POLICY school_visit_audit_logs_select ON school_visit_audit_logs FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS school_visit_audit_logs_insert ON school_visit_audit_logs;
CREATE POLICY school_visit_audit_logs_insert ON school_visit_audit_logs FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

GRANT SELECT, INSERT ON public.school_visit_audit_logs TO authenticated, service_role;

-- ============================================================
-- Widen notifications.type for school visit alerts
-- ============================================================
ALTER TABLE notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'school_visit_requested'));

-- ============================================================
-- Update redeem_invitation to guard school_visit_requests &
-- school_visit_audit_logs before deleting an empty solo account.
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM school_visit_requests WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM school_visit_audit_logs WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
