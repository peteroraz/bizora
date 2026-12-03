-- ADR-086: tools for Bizora support. What went wrong, under the code people see, and which emails were sent.

-- Every error answer the API gives (except "sign in again" and "not found" on reading), under the first 8 characters
-- of its request id: the support code the app shows. Words only as the person saw them; never what they sent.
-- Kept 30 days.
CREATE TABLE IF NOT EXISTS error_events (
  id uuid PRIMARY KEY,
  code char(8) NOT NULL,
  correlation_id varchar(80) NOT NULL,
  status smallint NOT NULL,
  error_code varchar(60) NOT NULL,
  message varchar(500) NOT NULL,
  method varchar(8) NOT NULL,
  path varchar(200) NOT NULL,
  tenant_id uuid,
  user_id uuid,
  user_agent varchar(300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS error_events_code_idx ON error_events (code);
CREATE INDEX IF NOT EXISTS error_events_tenant_idx ON error_events (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS error_events_created_idx ON error_events (created_at);

-- Each email Bizora sent or tried to send: to whom, what kind, whether the provider took it, and its id there, so
-- support can ask whether it was delivered. Never the content. Kept 90 days.
CREATE TABLE IF NOT EXISTS email_deliveries (
  id uuid PRIMARY KEY,
  to_address varchar(320) NOT NULL,
  kind varchar(30) NOT NULL,
  subject varchar(200) NOT NULL,
  status varchar(10) NOT NULL CHECK (status IN ('sent', 'failed', 'logged')),
  provider_id varchar(100),
  correlation_id varchar(80),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_deliveries_to_idx ON email_deliveries (lower(to_address), created_at DESC);
CREATE INDEX IF NOT EXISTS email_deliveries_created_idx ON email_deliveries (created_at);
