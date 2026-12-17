-- ADR-112: notifications and phone alerts for a person, from their books and groups, apart from business notifications
-- (which belong to a membership in one business).

CREATE TABLE account_notifications (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  space_id uuid REFERENCES spaces(id),
  kind varchar(40) NOT NULL,
  actor_name varchar(160),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  pushed_at timestamptz
);

CREATE INDEX account_notifications_inbox_idx ON account_notifications (user_id, created_at DESC);
CREATE INDEX account_notifications_unpushed_idx ON account_notifications (created_at) WHERE pushed_at IS NULL;

-- A phone (browser) a person turned alerts on for, for their books and groups. The endpoint is never shown back.
CREATE TABLE account_push_subscriptions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  endpoint varchar(1000) NOT NULL UNIQUE,
  p256dh varchar(100) NOT NULL,
  auth varchar(32) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz
);

CREATE INDEX account_push_subscriptions_user_idx ON account_push_subscriptions (user_id, created_at);
