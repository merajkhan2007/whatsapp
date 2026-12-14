-- ============================================================
-- 063_rbac_security.sql — Production-grade RBAC, account
--                         deactivation, session revocation,
--                         assignment scoping, and audit logs.
-- ============================================================

-- 1. Account user status, login tracking & session revocation columns
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS deactivated_by UUID NULL,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS session_revoked_at TIMESTAMPTZ NULL;

ALTER TABLE public.account_invitations
  ADD COLUMN IF NOT EXISTS invited_email TEXT NULL;

-- Harden profile privilege column guard so authenticated users
-- cannot self-modify account_role, account_id, is_active,
-- deactivated_at, deactivated_by, or session_revoked_at.
CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION
      'profiles are created by the signup trigger; they cannot be inserted directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.account_role IS DISTINCT FROM OLD.account_role
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
     OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by
     OR NEW.session_revoked_at IS DISTINCT FROM OLD.session_revoked_at
  THEN
    RAISE EXCEPTION
      'account_role, account_id, is_active and security columns cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_profile_privilege_columns() OWNER TO postgres;

DROP TRIGGER IF EXISTS enforce_profile_privilege_columns ON public.profiles;
CREATE TRIGGER enforce_profile_privilege_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns();

-- 2. Role Permissions Catalog
CREATE TABLE IF NOT EXISTS public.role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role account_role_enum NOT NULL,
  permission TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (role, permission)
);

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

INSERT INTO public.role_permissions (role, permission, description)
VALUES
  ('owner', 'crm.all', 'Full administrative access to all CRM modules'),
  ('owner', 'team.manage', 'Invite, assign roles, deactivate, reactivate and remove team members'),
  ('owner', 'settings.manage', 'Access and modify all workspace, WhatsApp, AI, security, billing and webhook settings'),
  ('owner', 'security.audit', 'View security audit logs, login history and revoke sessions'),
  ('owner', 'data.delete_export', 'Delete and export CRM records'),
  ('agent', 'conversations.assigned', 'View assigned and unassigned queue conversations'),
  ('agent', 'messages.send', 'Send and reply to WhatsApp messages on authorized conversations'),
  ('agent', 'ai.takeover', 'Take over or resume AI conversations'),
  ('agent', 'leads.operational', 'View and update permitted lead details and internal notes'),
  ('agent', 'followups.manage', 'Manage assigned deals and follow-ups'),
  ('agent', 'school_visits.operational', 'View permitted school visits and update visit statuses'),
  ('viewer', 'conversations.read', 'Read-only access to authorized conversations'),
  ('viewer', 'leads.read', 'Read-only access to authorized leads'),
  ('viewer', 'school_visits.read', 'Read-only access to school visit requests'),
  ('viewer', 'reports.read', 'Read-only access to reports, analytics and team activity')
ON CONFLICT (role, permission) DO NOTHING;

-- 3. Conversation Assignments History & Active Mapping
CREATE TABLE IF NOT EXISTS public.conversation_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  assigned_to UUID NOT NULL,
  assigned_by UUID NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unassigned_at TIMESTAMPTZ NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversation_assignments_active_conv
  ON public.conversation_assignments (conversation_id)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_conversation_assignments_account_assignee
  ON public.conversation_assignments (account_id, assigned_to)
  WHERE is_active = true;

ALTER TABLE public.conversation_assignments ENABLE ROW LEVEL SECURITY;

-- Backfill currently assigned conversations into conversation_assignments
INSERT INTO public.conversation_assignments (
  account_id,
  conversation_id,
  assigned_to,
  assigned_at,
  is_active
)
SELECT c.account_id, c.id, c.assigned_agent_id, COALESCE(c.updated_at, c.created_at, now()), true
FROM public.conversations c
WHERE c.assigned_agent_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.conversation_assignments ca
    WHERE ca.conversation_id = c.id
      AND ca.is_active = true
  );

-- Keep conversation_assignments synced when conversations.assigned_agent_id changes
CREATE OR REPLACE FUNCTION public.sync_conversation_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  UPDATE public.conversation_assignments
  SET is_active = false,
      unassigned_at = now()
  WHERE conversation_id = NEW.id
    AND is_active = true;

  IF NEW.assigned_agent_id IS NOT NULL THEN
    INSERT INTO public.conversation_assignments (
      account_id,
      conversation_id,
      assigned_to,
      assigned_by,
      assigned_at,
      is_active
    ) VALUES (
      NEW.account_id,
      NEW.id,
      NEW.assigned_agent_id,
      auth.uid(),
      now(),
      true
    );
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.sync_conversation_assignment() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sync_conversation_assignment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_conversation_assignment ON public.conversations;
CREATE TRIGGER sync_conversation_assignment
  AFTER INSERT OR UPDATE OF assigned_agent_id ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.sync_conversation_assignment();

-- 4. Security Audit Logs & Login History Tables
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  actor_user_id UUID NULL,
  actor_role TEXT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT NULL,
  user_agent TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_account_created
  ON public.audit_logs (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_account_action
  ON public.audit_logs (account_id, action, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.login_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('login', 'logout', 'session_revoked', 'login_blocked_deactivated')
  ),
  ip_address TEXT NULL,
  user_agent TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_login_history_account_created
  ON public.login_history (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_login_history_user_created
  ON public.login_history (user_id, created_at DESC);

ALTER TABLE public.login_history ENABLE ROW LEVEL SECURITY;

-- 5. Membership & Scoped Access Helper Functions
CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND p.is_active = true
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

ALTER FUNCTION public.is_account_member(UUID, account_role_enum) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.is_account_member(UUID, account_role_enum) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_access_conversation(
  p_account_id UUID,
  p_assigned_agent_id UUID,
  p_conversation_id UUID
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = p_account_id
      AND p.is_active = true
      AND (
        p.account_role IN ('owner', 'admin', 'viewer')
        OR (
          p.account_role = 'agent'
          AND (
            p_assigned_agent_id = auth.uid()
            OR p_assigned_agent_id IS NULL
            OR EXISTS (
              SELECT 1 FROM conversation_assignments ca
              WHERE ca.conversation_id = p_conversation_id
                AND ca.assigned_to = auth.uid()
                AND ca.is_active = true
            )
          )
        )
      )
  );
$$;

ALTER FUNCTION public.can_access_conversation(UUID, UUID, UUID) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.can_access_conversation(UUID, UUID, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_access_contact(
  p_account_id UUID,
  p_contact_id UUID,
  p_contact_user_id UUID DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = p_account_id
      AND p.is_active = true
      AND (
        p.account_role IN ('owner', 'admin', 'viewer')
        OR (
          p.account_role = 'agent'
          AND (
            p_contact_user_id = auth.uid()
            OR EXISTS (
              SELECT 1 FROM conversations c
              WHERE c.contact_id = p_contact_id
                AND c.account_id = p_account_id
                AND (
                  c.assigned_agent_id = auth.uid()
                  OR c.assigned_agent_id IS NULL
                  OR EXISTS (
                    SELECT 1 FROM conversation_assignments ca
                    WHERE ca.conversation_id = c.id
                      AND ca.assigned_to = auth.uid()
                      AND ca.is_active = true
                  )
                )
            )
            OR NOT EXISTS (
              SELECT 1 FROM conversations c2
              WHERE c2.contact_id = p_contact_id
                AND c2.account_id = p_account_id
            )
          )
        )
      )
  );
$$;

ALTER FUNCTION public.can_access_contact(UUID, UUID, UUID) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.can_access_contact(UUID, UUID, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_access_school_visit(
  p_account_id UUID,
  p_assigned_staff_id UUID
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = p_account_id
      AND p.is_active = true
      AND (
        p.account_role IN ('owner', 'admin', 'viewer')
        OR (
          p.account_role = 'agent'
          AND (p_assigned_staff_id = auth.uid() OR p_assigned_staff_id IS NULL)
        )
      )
  );
$$;

ALTER FUNCTION public.can_access_school_visit(UUID, UUID) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.can_access_school_visit(UUID, UUID) TO authenticated, service_role;

-- 6. Strict RLS Policies

-- role_permissions: active account members can read catalog
DROP POLICY IF EXISTS role_permissions_select ON public.role_permissions;
CREATE POLICY role_permissions_select ON public.role_permissions
  FOR SELECT USING (auth.uid() IS NOT NULL);

-- profiles: members read active workspace profiles (or own profile even if deactivated so UI can detect deactivated state)
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT USING (auth.uid() = user_id OR is_account_member(account_id));

-- accounts: owner-only update; active members read
DROP POLICY IF EXISTS accounts_update ON public.accounts;
CREATE POLICY accounts_update ON public.accounts
  FOR UPDATE
  USING (is_account_member(id, 'owner'))
  WITH CHECK (is_account_member(id, 'owner'));

-- account_invitations: OWNER-only
DROP POLICY IF EXISTS account_invitations_select ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_modify ON public.account_invitations;
CREATE POLICY account_invitations_select ON public.account_invitations
  FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY account_invitations_modify ON public.account_invitations
  FOR ALL
  USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));

-- whatsapp_config: OWNER-only (never expose tokens/credentials to agents/viewers)
DROP POLICY IF EXISTS whatsapp_config_select ON public.whatsapp_config;
DROP POLICY IF EXISTS whatsapp_config_insert ON public.whatsapp_config;
DROP POLICY IF EXISTS whatsapp_config_update ON public.whatsapp_config;
DROP POLICY IF EXISTS whatsapp_config_delete ON public.whatsapp_config;
CREATE POLICY whatsapp_config_select ON public.whatsapp_config
  FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY whatsapp_config_insert ON public.whatsapp_config
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY whatsapp_config_update ON public.whatsapp_config
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY whatsapp_config_delete ON public.whatsapp_config
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- ai_configs: OWNER-only (protects OpenAI/LLM API keys & prompts)
DROP POLICY IF EXISTS ai_configs_select ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_insert ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_update ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_delete ON public.ai_configs;
CREATE POLICY ai_configs_select ON public.ai_configs
  FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY ai_configs_insert ON public.ai_configs
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY ai_configs_update ON public.ai_configs
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY ai_configs_delete ON public.ai_configs
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- ai_knowledge_documents / chunks / usage: OWNER-only
DROP POLICY IF EXISTS ai_knowledge_documents_select ON public.ai_knowledge_documents;
DROP POLICY IF EXISTS ai_knowledge_documents_insert ON public.ai_knowledge_documents;
DROP POLICY IF EXISTS ai_knowledge_documents_update ON public.ai_knowledge_documents;
DROP POLICY IF EXISTS ai_knowledge_documents_delete ON public.ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_select ON public.ai_knowledge_documents
  FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY ai_knowledge_documents_insert ON public.ai_knowledge_documents
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY ai_knowledge_documents_update ON public.ai_knowledge_documents
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY ai_knowledge_documents_delete ON public.ai_knowledge_documents
  FOR DELETE USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS ai_knowledge_chunks_select ON public.ai_knowledge_chunks;
DROP POLICY IF EXISTS ai_knowledge_chunks_insert ON public.ai_knowledge_chunks;
DROP POLICY IF EXISTS ai_knowledge_chunks_update ON public.ai_knowledge_chunks;
DROP POLICY IF EXISTS ai_knowledge_chunks_delete ON public.ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_select ON public.ai_knowledge_chunks
  FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY ai_knowledge_chunks_insert ON public.ai_knowledge_chunks
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY ai_knowledge_chunks_update ON public.ai_knowledge_chunks
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY ai_knowledge_chunks_delete ON public.ai_knowledge_chunks
  FOR DELETE USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS ai_usage_log_select ON public.ai_usage_log;
CREATE POLICY ai_usage_log_select ON public.ai_usage_log
  FOR SELECT USING (is_account_member(account_id, 'owner'));

-- api_keys & webhook_endpoints: OWNER-only (read & write)
DROP POLICY IF EXISTS api_keys_select ON public.api_keys;
DROP POLICY IF EXISTS api_keys_insert ON public.api_keys;
DROP POLICY IF EXISTS api_keys_update ON public.api_keys;
DROP POLICY IF EXISTS api_keys_delete ON public.api_keys;
CREATE POLICY api_keys_select ON public.api_keys
  FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY api_keys_insert ON public.api_keys
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY api_keys_update ON public.api_keys
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY api_keys_delete ON public.api_keys
  FOR DELETE USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS webhook_endpoints_select ON public.webhook_endpoints;
DROP POLICY IF EXISTS webhook_endpoints_insert ON public.webhook_endpoints;
DROP POLICY IF EXISTS webhook_endpoints_update ON public.webhook_endpoints;
DROP POLICY IF EXISTS webhook_endpoints_delete ON public.webhook_endpoints;
CREATE POLICY webhook_endpoints_select ON public.webhook_endpoints
  FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY webhook_endpoints_insert ON public.webhook_endpoints
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY webhook_endpoints_update ON public.webhook_endpoints
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY webhook_endpoints_delete ON public.webhook_endpoints
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- audit_logs & login_history: OWNER-only read
DROP POLICY IF EXISTS audit_logs_select ON public.audit_logs;
CREATE POLICY audit_logs_select ON public.audit_logs
  FOR SELECT USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS login_history_select ON public.login_history;
CREATE POLICY login_history_select ON public.login_history
  FOR SELECT USING (is_account_member(account_id, 'owner'));

-- Settings-class metadata tables: active member read, OWNER-only modify
DROP POLICY IF EXISTS tags_insert ON public.tags;
DROP POLICY IF EXISTS tags_update ON public.tags;
DROP POLICY IF EXISTS tags_delete ON public.tags;
CREATE POLICY tags_insert ON public.tags
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY tags_update ON public.tags
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY tags_delete ON public.tags
  FOR DELETE USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS custom_fields_insert ON public.custom_fields;
DROP POLICY IF EXISTS custom_fields_update ON public.custom_fields;
DROP POLICY IF EXISTS custom_fields_delete ON public.custom_fields;
CREATE POLICY custom_fields_insert ON public.custom_fields
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY custom_fields_update ON public.custom_fields
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY custom_fields_delete ON public.custom_fields
  FOR DELETE USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS pipelines_insert ON public.pipelines;
DROP POLICY IF EXISTS pipelines_update ON public.pipelines;
DROP POLICY IF EXISTS pipelines_delete ON public.pipelines;
CREATE POLICY pipelines_insert ON public.pipelines
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY pipelines_update ON public.pipelines
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY pipelines_delete ON public.pipelines
  FOR DELETE USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS pipeline_stages_modify ON public.pipeline_stages;
CREATE POLICY pipeline_stages_modify ON public.pipeline_stages
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM pipelines p
      WHERE p.id = pipeline_stages.pipeline_id
        AND is_account_member(p.account_id, 'owner')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM pipelines p
      WHERE p.id = pipeline_stages.pipeline_id
        AND is_account_member(p.account_id, 'owner')
    )
  );

DROP POLICY IF EXISTS message_templates_insert ON public.message_templates;
DROP POLICY IF EXISTS message_templates_update ON public.message_templates;
DROP POLICY IF EXISTS message_templates_delete ON public.message_templates;
CREATE POLICY message_templates_insert ON public.message_templates
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY message_templates_update ON public.message_templates
  FOR UPDATE USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY message_templates_delete ON public.message_templates
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- Contacts (Leads): scoped by can_access_contact; DELETE OWNER-only
DROP POLICY IF EXISTS contacts_select ON public.contacts;
DROP POLICY IF EXISTS contacts_insert ON public.contacts;
DROP POLICY IF EXISTS contacts_update ON public.contacts;
DROP POLICY IF EXISTS contacts_delete ON public.contacts;
CREATE POLICY contacts_select ON public.contacts
  FOR SELECT USING (can_access_contact(account_id, id, user_id));
CREATE POLICY contacts_insert ON public.contacts
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY contacts_update ON public.contacts
  FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND can_access_contact(account_id, id, user_id))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY contacts_delete ON public.contacts
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- Contact Notes: scoped by contact access; DELETE OWNER-only
DROP POLICY IF EXISTS contact_notes_select ON public.contact_notes;
DROP POLICY IF EXISTS contact_notes_insert ON public.contact_notes;
DROP POLICY IF EXISTS contact_notes_update ON public.contact_notes;
DROP POLICY IF EXISTS contact_notes_delete ON public.contact_notes;
CREATE POLICY contact_notes_select ON public.contact_notes
  FOR SELECT USING (can_access_contact(account_id, contact_id, NULL));
CREATE POLICY contact_notes_insert ON public.contact_notes
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent') AND can_access_contact(account_id, contact_id, NULL));
CREATE POLICY contact_notes_update ON public.contact_notes
  FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND can_access_contact(account_id, contact_id, NULL))
  WITH CHECK (is_account_member(account_id, 'agent') AND can_access_contact(account_id, contact_id, NULL));
CREATE POLICY contact_notes_delete ON public.contact_notes
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- Conversations: scoped by assignment; DELETE OWNER-only
DROP POLICY IF EXISTS conversations_select ON public.conversations;
DROP POLICY IF EXISTS conversations_insert ON public.conversations;
DROP POLICY IF EXISTS conversations_update ON public.conversations;
DROP POLICY IF EXISTS conversations_delete ON public.conversations;
CREATE POLICY conversations_select ON public.conversations
  FOR SELECT USING (can_access_conversation(account_id, assigned_agent_id, id));
CREATE POLICY conversations_insert ON public.conversations
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY conversations_update ON public.conversations
  FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND can_access_conversation(account_id, assigned_agent_id, id))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY conversations_delete ON public.conversations
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- Messages & Reactions: inherit conversation access; DELETE OWNER-only
DROP POLICY IF EXISTS messages_select ON public.messages;
DROP POLICY IF EXISTS messages_modify ON public.messages;
DROP POLICY IF EXISTS messages_insert ON public.messages;
DROP POLICY IF EXISTS messages_update ON public.messages;
DROP POLICY IF EXISTS messages_delete ON public.messages;
CREATE POLICY messages_select ON public.messages
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
        AND can_access_conversation(c.account_id, c.assigned_agent_id, c.id)
    )
  );
CREATE POLICY messages_insert ON public.messages
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
        AND is_account_member(c.account_id, 'agent')
        AND can_access_conversation(c.account_id, c.assigned_agent_id, c.id)
    )
  );
CREATE POLICY messages_update ON public.messages
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
        AND is_account_member(c.account_id, 'agent')
        AND can_access_conversation(c.account_id, c.assigned_agent_id, c.id)
    )
  );
CREATE POLICY messages_delete ON public.messages
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
        AND is_account_member(c.account_id, 'owner')
    )
  );

DROP POLICY IF EXISTS message_reactions_select ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_modify ON public.message_reactions;
CREATE POLICY message_reactions_select ON public.message_reactions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = message_reactions.message_id
        AND can_access_conversation(c.account_id, c.assigned_agent_id, c.id)
    )
  );
CREATE POLICY message_reactions_modify ON public.message_reactions
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = message_reactions.message_id
        AND is_account_member(c.account_id, 'agent')
        AND can_access_conversation(c.account_id, c.assigned_agent_id, c.id)
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = message_reactions.message_id
        AND is_account_member(c.account_id, 'agent')
        AND can_access_conversation(c.account_id, c.assigned_agent_id, c.id)
    )
  );

-- conversation_assignments RLS
DROP POLICY IF EXISTS conversation_assignments_select ON public.conversation_assignments;
DROP POLICY IF EXISTS conversation_assignments_insert ON public.conversation_assignments;
DROP POLICY IF EXISTS conversation_assignments_update ON public.conversation_assignments;
DROP POLICY IF EXISTS conversation_assignments_delete ON public.conversation_assignments;
CREATE POLICY conversation_assignments_select ON public.conversation_assignments
  FOR SELECT USING (
    is_account_member(account_id, 'owner')
    OR (is_account_member(account_id) AND assigned_to = auth.uid())
  );
CREATE POLICY conversation_assignments_insert ON public.conversation_assignments
  FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY conversation_assignments_update ON public.conversation_assignments
  FOR UPDATE USING (is_account_member(account_id, 'owner'));
CREATE POLICY conversation_assignments_delete ON public.conversation_assignments
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- School visits: scoped by assignment for Agent; read-only for Viewer; DELETE OWNER-only
DROP POLICY IF EXISTS school_visit_requests_select ON public.school_visit_requests;
DROP POLICY IF EXISTS school_visit_requests_insert ON public.school_visit_requests;
DROP POLICY IF EXISTS school_visit_requests_update ON public.school_visit_requests;
DROP POLICY IF EXISTS school_visit_requests_delete ON public.school_visit_requests;
CREATE POLICY school_visit_requests_select ON public.school_visit_requests
  FOR SELECT USING (can_access_school_visit(account_id, assigned_staff_id));
CREATE POLICY school_visit_requests_insert ON public.school_visit_requests
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY school_visit_requests_update ON public.school_visit_requests
  FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND can_access_school_visit(account_id, assigned_staff_id))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY school_visit_requests_delete ON public.school_visit_requests
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- 7. Security & Team Management RPCs

CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_caller_active BOOLEAN;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_primary_owner_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM profiles
  WHERE user_id IN (auth.uid(), p_user_id)
  ORDER BY user_id
  FOR UPDATE;

  SELECT account_id, account_role, is_active
  INTO v_caller_account_id, v_caller_role, v_caller_active
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL OR NOT COALESCE(v_caller_active, false) THEN
    RAISE EXCEPTION 'Caller has no active account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can change member roles'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT owner_user_id INTO v_primary_owner_id
  FROM accounts
  WHERE id = v_caller_account_id;

  IF p_user_id = v_primary_owner_id THEN
    RAISE EXCEPTION 'The primary owner cannot be demoted'
      USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role NOT IN ('agent', 'viewer') THEN
    RAISE EXCEPTION 'Role must be agent or viewer'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;

  INSERT INTO audit_logs (
    account_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata
  ) VALUES (
    v_caller_account_id,
    auth.uid(),
    v_caller_role::TEXT,
    'team.role_changed',
    'member',
    p_user_id::TEXT,
    jsonb_build_object('previous_role', v_target_role::TEXT, 'new_role', p_new_role::TEXT)
  );
END;
$$;

ALTER FUNCTION public.set_member_role(UUID, account_role_enum) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_member_role(UUID, account_role_enum) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, account_role_enum) TO authenticated;

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_caller_active BOOLEAN;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_primary_owner_id UUID;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM profiles
  WHERE user_id IN (auth.uid(), p_user_id)
  ORDER BY user_id
  FOR UPDATE;

  SELECT account_id, account_role, is_active
  INTO v_caller_account_id, v_caller_role, v_caller_active
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL OR NOT COALESCE(v_caller_active, false) THEN
    RAISE EXCEPTION 'Caller has no active account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can remove team members'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself'
      USING ERRCODE = '22023';
  END IF;

  SELECT owner_user_id INTO v_primary_owner_id
  FROM accounts
  WHERE id = v_caller_account_id;

  IF p_user_id = v_primary_owner_id THEN
    RAISE EXCEPTION 'Cannot remove the primary account owner'
      USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  UPDATE conversations
  SET assigned_agent_id = NULL
  WHERE account_id = v_target_account_id
    AND assigned_agent_id = p_user_id;

  UPDATE conversation_assignments
  SET is_active = false,
      unassigned_at = now()
  WHERE account_id = v_target_account_id
    AND assigned_to = p_user_id
    AND is_active = true;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner',
      is_active = true,
      deactivated_at = NULL,
      deactivated_by = NULL,
      session_revoked_at = now()
  WHERE user_id = p_user_id;

  INSERT INTO audit_logs (
    account_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata
  ) VALUES (
    v_caller_account_id,
    auth.uid(),
    v_caller_role::TEXT,
    'team.member_removed',
    'member',
    p_user_id::TEXT,
    jsonb_build_object('email', v_target_email, 'previous_role', v_target_role::TEXT)
  );

  RETURN v_new_account_id;
END;
$$;

ALTER FUNCTION public.remove_account_member(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_member_active_status(
  p_user_id UUID,
  p_is_active BOOLEAN
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_caller_active BOOLEAN;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_email TEXT;
  v_primary_owner_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM profiles
  WHERE user_id IN (auth.uid(), p_user_id)
  ORDER BY user_id
  FOR UPDATE;

  SELECT account_id, account_role, is_active
  INTO v_caller_account_id, v_caller_role, v_caller_active
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL OR NOT COALESCE(v_caller_active, false) THEN
    RAISE EXCEPTION 'Caller has no active account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can activate or deactivate members'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot deactivate your own account'
      USING ERRCODE = '22023';
  END IF;

  SELECT owner_user_id INTO v_primary_owner_id
  FROM accounts
  WHERE id = v_caller_account_id;

  IF p_user_id = v_primary_owner_id THEN
    RAISE EXCEPTION 'The primary owner cannot be deactivated'
      USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role, email
  INTO v_target_account_id, v_target_role, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'The owner account cannot be deactivated'
      USING ERRCODE = '42501';
  END IF;

  UPDATE profiles
  SET is_active = p_is_active,
      deactivated_at = CASE WHEN p_is_active THEN NULL ELSE now() END,
      deactivated_by = CASE WHEN p_is_active THEN NULL ELSE auth.uid() END,
      session_revoked_at = CASE WHEN p_is_active THEN session_revoked_at ELSE now() END
  WHERE user_id = p_user_id;

  INSERT INTO audit_logs (
    account_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata
  ) VALUES (
    v_caller_account_id,
    auth.uid(),
    v_caller_role::TEXT,
    CASE WHEN p_is_active THEN 'team.member_reactivated' ELSE 'team.member_deactivated' END,
    'member',
    p_user_id::TEXT,
    jsonb_build_object('email', v_target_email, 'is_active', p_is_active)
  );
END;
$$;

ALTER FUNCTION public.set_member_active_status(UUID, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_member_active_status(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_member_active_status(UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_member_sessions(
  p_user_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_caller_active BOOLEAN;
  v_target_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM profiles
  WHERE user_id IN (auth.uid(), p_user_id)
  ORDER BY user_id
  FOR UPDATE;

  SELECT account_id, account_role, is_active
  INTO v_caller_account_id, v_caller_role, v_caller_active
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL OR NOT COALESCE(v_caller_active, false) THEN
    RAISE EXCEPTION 'Caller has no active account' USING ERRCODE = '42501';
  END IF;

  SELECT account_id INTO v_target_account_id
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL OR v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id <> auth.uid() AND v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can revoke another member''s sessions'
      USING ERRCODE = '42501';
  END IF;

  UPDATE profiles
  SET session_revoked_at = now()
  WHERE user_id = p_user_id;

  INSERT INTO login_history (account_id, user_id, event_type)
  VALUES (v_caller_account_id, p_user_id, 'session_revoked');

  INSERT INTO audit_logs (
    account_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata
  ) VALUES (
    v_caller_account_id,
    auth.uid(),
    v_caller_role::TEXT,
    'security.session_revoked',
    'member',
    p_user_id::TEXT,
    jsonb_build_object('self', p_user_id = auth.uid())
  );
END;
$$;

ALTER FUNCTION public.revoke_member_sessions(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.revoke_member_sessions(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_member_sessions(UUID) TO authenticated;

-- Update redeem_invitation to also guard conversation_assignments and log audit trail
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
