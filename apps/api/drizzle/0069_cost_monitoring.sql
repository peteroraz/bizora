-- ADR-093: what running Bizora costs. Bizora staff only; no business sees these tables.

-- Each business's activity, measured as it happens and added up per day (Africa/Lagos). Activity without a business
-- (sign-in pages, the admin portal, jobs) has tenant_id 00000000-0000-0000-0000-000000000000.
CREATE TABLE IF NOT EXISTS cost_usage_daily (
  day date NOT NULL,
  tenant_id uuid NOT NULL,
  activity varchar(20) NOT NULL,
  detail varchar(40) NOT NULL DEFAULT '',
  count bigint NOT NULL DEFAULT 0,
  tokens_in bigint NOT NULL DEFAULT 0,
  tokens_out bigint NOT NULL DEFAULT 0,
  server_ms bigint NOT NULL DEFAULT 0,
  bytes bigint NOT NULL DEFAULT 0,
  -- Billionths of a US dollar, at the rates in force that day.
  cost_nanos bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cost_usage_daily_pk PRIMARY KEY (day, tenant_id, activity, detail),
  CONSTRAINT cost_usage_daily_activity_ck CHECK (activity IN ('request', 'ai_read', 'email', 'pdf', 'push', 'storage'))
);
CREATE INDEX IF NOT EXISTS cost_usage_daily_tenant_idx ON cost_usage_daily (tenant_id, day);

-- The prices activity is costed at, each from a date.
CREATE TABLE IF NOT EXISTS cost_rates (
  key varchar(30) NOT NULL,
  effective_from date NOT NULL,
  usd numeric(20, 9) NOT NULL,
  set_by uuid,
  reason varchar(300),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cost_rates_pk PRIMARY KEY (key, effective_from),
  CONSTRAINT cost_rates_usd_ck CHECK (usd >= 0)
);
INSERT INTO cost_rates (key, effective_from, usd, reason) VALUES
  ('ai.input', '2026-01-01', 0.75, 'Gemini 3.8 Flash, introductory price per 1M tokens sent'),
  ('ai.output', '2026-01-01', 3.75, 'Gemini 3.8 Flash, introductory price per 1M tokens back'),
  ('ai.input', '2027-01-01', 1.50, 'Gemini 3.8 Flash, standard price from 1 Jan 2027'),
  ('ai.output', '2027-01-01', 7.50, 'Gemini 3.8 Flash, standard price from 1 Jan 2027'),
  ('server.cpu', '2026-01-01', 0.000024, 'Cloud Run, CPU only while answering, Tier 1 region'),
  ('server.memory', '2026-01-01', 0.0000025, 'Cloud Run, memory only while answering, Tier 1 region'),
  ('request', '2026-01-01', 0.40, 'Cloud Run, per 1M requests'),
  ('egress', '2026-01-01', 0.12, 'Google Cloud internet traffic, per GB'),
  ('email', '2026-01-01', 0, 'Resend free plan; $0.0004 an email on Pro'),
  ('storage', '2026-01-01', 0.17, 'Cloud SQL SSD disk, per GB a month')
ON CONFLICT DO NOTHING;

-- Services paid by the month, entered by Bizora staff. Google's are left out on days its bill was brought in.
CREATE TABLE IF NOT EXISTS cost_fixed (
  id uuid PRIMARY KEY,
  name varchar(120) NOT NULL,
  provider varchar(10) NOT NULL,
  monthly_micros bigint NOT NULL,
  starts_on date NOT NULL,
  ends_on date,
  note varchar(300),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cost_fixed_provider_ck CHECK (provider IN ('google', 'other')),
  CONSTRAINT cost_fixed_amount_ck CHECK (monthly_micros >= 0),
  CONSTRAINT cost_fixed_dates_ck CHECK (ends_on IS NULL OR ends_on >= starts_on)
);

-- Google's own bill for this project, by day and service, from its billing export (net of credits).
CREATE TABLE IF NOT EXISTS cost_google_daily (
  day date NOT NULL,
  service varchar(120) NOT NULL,
  cost_micros bigint NOT NULL,
  credits_micros bigint NOT NULL DEFAULT 0,
  currency char(3) NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cost_google_daily_pk PRIMARY KEY (day, service)
);
