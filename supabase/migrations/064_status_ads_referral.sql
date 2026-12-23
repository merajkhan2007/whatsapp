-- ============================================================
-- 064_status_ads_referral.sql — Track Click-to-WhatsApp &
--                               WhatsApp Status Ad referrals
-- ============================================================

CREATE TABLE IF NOT EXISTS public.ad_referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  source_type TEXT NULL,
  source_id TEXT NULL,
  source_url TEXT NULL,
  headline TEXT NULL,
  body TEXT NULL,
  media_type TEXT NULL,
  ctwa_clid TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_referrals_conv_msg
  ON public.ad_referrals (conversation_id, message_id);

CREATE INDEX IF NOT EXISTS idx_ad_referrals_account_created
  ON public.ad_referrals (account_id, created_at DESC);

ALTER TABLE public.ad_referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_referrals_select ON public.ad_referrals;
CREATE POLICY ad_referrals_select ON public.ad_referrals
  FOR SELECT USING (can_access_contact(account_id, contact_id, NULL));

DROP POLICY IF EXISTS ad_referrals_modify ON public.ad_referrals;
CREATE POLICY ad_referrals_modify ON public.ad_referrals
  FOR ALL USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ad_source_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS ad_source_type TEXT NULL,
  ADD COLUMN IF NOT EXISTS ad_headline TEXT NULL,
  ADD COLUMN IF NOT EXISTS ad_body TEXT NULL,
  ADD COLUMN IF NOT EXISTS ad_ctwa_clid TEXT NULL,
  ADD COLUMN IF NOT EXISTS ad_referred_at TIMESTAMPTZ NULL;

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS lead_source TEXT NULL,
  ADD COLUMN IF NOT EXISTS ad_headline TEXT NULL;

-- Include `ad_referrals` in `redeem_invitation`'s domain-data check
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
    UNION ALL SELECT 1 FROM conversation_assignments WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id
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
      account_role = v_inv.role,
      is_active = true,
      deactivated_at = NULL,
      deactivated_by = NULL,
      session_revoked_at = NULL
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  INSERT INTO audit_logs (
    account_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata
  ) VALUES (
    v_inv.account_id,
    v_caller_id,
    v_inv.role::TEXT,
    'team.invitation_accepted',
    'invitation',
    v_inv.id::TEXT,
    jsonb_build_object('role', v_inv.role::TEXT, 'invited_email', v_inv.invited_email)
  );

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
