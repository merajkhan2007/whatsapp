-- ============================================================
-- 061_ai_handover_config.sql — configurable AI reply limit & handover
--
-- 1. Replaces the legacy 1..20 cap (default 3) on
--    `ai_configs.auto_reply_max_per_conversation` with `>= 0`,
--    defaulting to `0` (`0 = unlimited`).
-- 2. Adds `ai_configs.auto_handoff_enabled` (default true) so admins
--    can toggle automatic human handover independently of explicit
--    human-request handovers.
-- 3. Updates `claim_ai_reply_slot` so `max_replies <= 0` permits
--    unlimited AI replies while still enforcing `NOT ai_autoreply_disabled`
--    and `assigned_agent_id IS NULL`.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_auto_reply_max_per_conversation_check;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_auto_reply_max_per_conversation_check
  CHECK (auto_reply_max_per_conversation >= 0);

ALTER TABLE ai_configs
  ALTER COLUMN auto_reply_max_per_conversation SET DEFAULT 0;

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS auto_handoff_enabled boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.claim_ai_reply_slot(
  conversation_id uuid,
  max_replies integer
)
RETURNS boolean AS $$
  WITH claimed AS (
    UPDATE conversations
    SET ai_reply_count = ai_reply_count + 1
    WHERE id = conversation_id
      AND (max_replies <= 0 OR ai_reply_count < max_replies)
      AND NOT ai_autoreply_disabled
      AND assigned_agent_id IS NULL
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) TO service_role;
