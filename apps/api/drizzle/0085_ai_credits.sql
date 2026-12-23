-- ADR-120: AI credits. Photo and voice reads are paid for by what they cost, not counted: one credit is $0.001 of
-- Google's price for the tokens a read uses. Plans give credits a month; they renew on the 1st and do not carry over.

-- A month of credits for a business (scope 'business', the tenant) or a person's My Books (scope 'user').
-- Kept in nanodollars: 1 credit = 1,000,000. `reserved` holds reads under way, so two phones can't both take the last.
CREATE TABLE ai_credits (
  scope varchar(8) NOT NULL CHECK (scope IN ('business', 'user')),
  scope_id uuid NOT NULL,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  used_nanos bigint NOT NULL DEFAULT 0 CHECK (used_nanos >= 0),
  reserved_nanos bigint NOT NULL DEFAULT 0 CHECK (reserved_nanos >= 0),
  reads integer NOT NULL DEFAULT 0 CHECK (reads >= 0),
  warned_low_at timestamptz,
  warned_out_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, scope_id, month)
);

-- Sound is priced apart from text (Flash-Lite: $0.50 per 1M audio tokens sent, $0.25 for text).
INSERT INTO cost_rates (key, effective_from, usd, reason)
VALUES ('ai.audio', (now() AT TIME ZONE 'Africa/Lagos')::date, 0.50, 'Gemini 3.1 Flash-Lite, per 1M audio tokens sent (ADR-120)')
ON CONFLICT (key, effective_from) DO NOTHING;

-- Business plans: reads a day become credits a month. The plans on sale get the owner's numbers (23 Dec 2026); any
-- other plan gets 45 credits for each daily read (30 days at about 1.5 credits a read).
UPDATE plans
SET limits = (limits - 'ai_daily_reads') || jsonb_build_object('ai_monthly_credits',
  CASE code WHEN 'free' THEN 200 WHEN 'growth' THEN 1500 WHEN 'pro' THEN 4500 ELSE coalesce((limits ->> 'ai_daily_reads')::int, 100) * 45 END);

-- Plans already switched on keep what they were sold with, in credits.
UPDATE subscriptions
SET limits = (limits - 'ai_daily_reads') || jsonb_build_object('ai_monthly_credits',
  CASE plan_code WHEN 'free' THEN 200 WHEN 'growth' THEN 1500 WHEN 'pro' THEN 4500 ELSE coalesce((limits ->> 'ai_daily_reads')::int, 100) * 45 END);

-- Numbers Bukzora set for one business.
UPDATE organization_plans
SET limit_overrides = (limit_overrides - 'ai_daily_reads') || jsonb_build_object('ai_monthly_credits', (limit_overrides ->> 'ai_daily_reads')::int * 45)
WHERE limit_overrides ? 'ai_daily_reads';

-- My Books: receipt reads and voice records a day become credits a month (300 on the free plan).
UPDATE space_plans
SET limits = (limits - 'receipt_scans_per_day' - 'voice_records_per_day') || jsonb_build_object('ai_credits_per_month', 300)
WHERE product = 'my_books';
