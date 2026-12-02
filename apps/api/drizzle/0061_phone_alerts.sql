-- ADR-083: phone alerts (web push) for in-app notifications.

-- One row per phone (browser) that turned alerts on. The address is a browser push service's (checked on the way
-- in) and works like a password for sending to that phone, so it is never shown back. A phone gets the alerts of
-- the person and business it was last signed in to.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  user_id uuid NOT NULL,
  endpoint varchar(1000) NOT NULL,
  p256dh varchar(100) NOT NULL,
  auth varchar(32) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  CONSTRAINT push_subscriptions_membership_fk FOREIGN KEY (tenant_id, membership_id) REFERENCES memberships (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_key ON push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS push_subscriptions_member_idx ON push_subscriptions (tenant_id, membership_id);

-- When the alert for a notification was handled (sent, or nobody to send to). Older notifications count as handled,
-- so nobody gets alerts for things that happened before this release.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS pushed_at timestamptz;
UPDATE notifications SET pushed_at = created_at WHERE pushed_at IS NULL;
CREATE INDEX IF NOT EXISTS notifications_push_due_idx ON notifications (created_at) WHERE pushed_at IS NULL;
