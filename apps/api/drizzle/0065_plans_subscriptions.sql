-- ADR-087: plans Bizora sells by hand, payments recorded by Bizora staff, and subscriptions with dates.

-- What kind of plan: Free (where every business starts and returns), paid (sold), or internal (unlimited, set by hand
-- for tests and special cases; never offered).
ALTER TABLE plans ADD COLUMN IF NOT EXISTS kind varchar(10) NOT NULL DEFAULT 'paid' CHECK (kind IN ('free', 'paid', 'internal'));
ALTER TABLE plans ADD COLUMN IF NOT EXISTS description varchar(300);
ALTER TABLE plans ADD COLUMN IF NOT EXISTS retired boolean NOT NULL DEFAULT false;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
UPDATE plans SET kind = 'free' WHERE code = 'free';
UPDATE plans SET kind = 'internal', name = 'Starter (old, unlimited)' WHERE code = 'starter';
UPDATE plans SET kind = 'internal', name = 'Unlimited (internal)' WHERE code = 'business';
-- Bizora Online becomes a plan feature; every plan so far had it.
UPDATE plans SET limits = jsonb_set(limits, '{features,online}', 'true'::jsonb, true) WHERE NOT (limits -> 'features') ? 'online';

-- Two example paid plans to start from, with no prices: they cannot be sold until prices are set.
INSERT INTO plans (code, name, kind, description, limits) VALUES
  ('growth', 'Growth', 'paid', 'For a growing shop: more shops, staff and reads, Bizora Online and WhatsApp sending.',
   '{"max_branches": 5, "max_staff": 5, "max_devices": 3, "ai_daily_reads": 30, "features": {"multi_currency": true, "whatsapp_automation": true, "advanced_reports": true, "ai": true, "integrations": true, "online": true}}'::jsonb),
  ('pro', 'Business', 'paid', 'For a business with several shops and a team.',
   '{"max_branches": 20, "max_staff": 50, "max_devices": 20, "ai_daily_reads": 100, "features": {"multi_currency": true, "whatsapp_automation": true, "advanced_reports": true, "ai": true, "integrations": true, "online": true}}'::jsonb)
ON CONFLICT (code) DO NOTHING;

-- Price per length, in kobo. A length with no price is not for sale.
CREATE TABLE IF NOT EXISTS plan_prices (
  plan_code varchar(32) NOT NULL REFERENCES plans (code),
  months smallint NOT NULL CHECK (months IN (1, 3, 6, 12)),
  currency char(3) NOT NULL DEFAULT 'NGN',
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plan_code, months, currency)
);

-- Money a business paid Bizora, recorded by Bizora staff. Never edited or deleted: a wrong one is voided with a reason.
CREATE TABLE IF NOT EXISTS billing_payments (
  id uuid PRIMARY KEY,
  number bigserial NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES organizations (id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency char(3) NOT NULL DEFAULT 'NGN',
  method varchar(10) NOT NULL CHECK (method IN ('transfer', 'cash', 'pos', 'other')),
  reference varchar(120),
  paid_on date NOT NULL,
  note varchar(300),
  proof bytea,
  proof_type varchar(30),
  recorded_by_staff_id uuid NOT NULL REFERENCES admin_staff (id),
  voided_at timestamptz,
  voided_by_staff_id uuid REFERENCES admin_staff (id),
  void_reason varchar(300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_payments_tenant_idx ON billing_payments (tenant_id, paid_on DESC);
CREATE INDEX IF NOT EXISTS billing_payments_paid_idx ON billing_payments (paid_on);

-- A plan in force from one day to another, inclusive, in the business's own time zone. The plan's numbers and features
-- are copied as they were, so changing a plan later never changes what someone already paid for. Never edited: ending
-- early sets ended_early_at with a reason.
CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES organizations (id),
  plan_code varchar(32) NOT NULL REFERENCES plans (code),
  plan_name varchar(80) NOT NULL,
  limits jsonb NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  source varchar(10) NOT NULL CHECK (source IN ('payment', 'free_time')),
  payment_id uuid UNIQUE REFERENCES billing_payments (id),
  months smallint,
  price_minor bigint,
  reason varchar(300),
  created_by_staff_id uuid NOT NULL REFERENCES admin_staff (id),
  ended_early_at timestamptz,
  ended_by_staff_id uuid REFERENCES admin_staff (id),
  end_reason varchar(300),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on),
  CHECK ((source = 'payment') = (payment_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS subscriptions_tenant_idx ON subscriptions (tenant_id, ends_on DESC);
CREATE INDEX IF NOT EXISTS subscriptions_ends_idx ON subscriptions (ends_on) WHERE ended_early_at IS NULL;
