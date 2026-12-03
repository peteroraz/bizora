-- ADR-084: the Free plan (owner, 3 Dec). Every new business starts on it, and every business that was on the
-- unlimited Starter plan moves to it: 2 shops, 1 staff besides the owner, 1 shop phone, 5 photo and voice reads a
-- shop a day. Anyone already over a number keeps what they have; only adding more is refused. Numbers set for one
-- business in the Admin portal still win over the plan. Starter and Business stay, unlimited, for businesses moved
-- to them by hand until paid plans are set up.
INSERT INTO plans (code, name, limits) VALUES
  ('free', 'Free', '{"max_branches": 2, "max_staff": 1, "max_devices": 1, "ai_daily_reads": 5, "features": {"multi_currency": true, "whatsapp_automation": true, "advanced_reports": true, "ai": true, "integrations": true}}'::jsonb)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, limits = EXCLUDED.limits;

UPDATE organization_plans SET plan_code = 'free', started_at = now() WHERE plan_code = 'starter';
