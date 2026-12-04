-- ADR-089: each reminder sent about a plan ending, so the daily run never sends the same one twice.
-- days_before: 7, 3, 1 or 0 (the last day); -1 is "your plan has ended".
CREATE TABLE plan_reminders (
  subscription_id uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  days_before smallint NOT NULL,
  tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscription_id, days_before),
  CONSTRAINT plan_reminders_days_ck CHECK (days_before IN (7, 3, 1, 0, -1))
);
CREATE INDEX plan_reminders_tenant_idx ON plan_reminders (tenant_id, sent_at DESC);
