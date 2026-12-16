-- ADR-108: plans for My Books and Cooperatives, the per-person pilot switch, and daily usage counts.
-- Kept apart from business plans (plans, plan_prices) so a book or group plan can never be offered to, or read for, a business.

CREATE TABLE space_plans (
  code varchar(32) PRIMARY KEY,
  product varchar(16) NOT NULL CHECK (product IN ('my_books', 'cooperatives')),
  name varchar(80) NOT NULL,
  description varchar(300),
  kind varchar(10) NOT NULL DEFAULT 'paid' CHECK (kind IN ('free', 'paid')),
  limits jsonb NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  retired boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (is_default AND retired))
);

-- One default plan per product at most (My Books: the plan everyone has unless staff choose another).
CREATE UNIQUE INDEX space_plans_one_default ON space_plans (product) WHERE is_default;

CREATE TABLE space_plan_prices (
  plan_code varchar(32) NOT NULL REFERENCES space_plans(code),
  months smallint NOT NULL CHECK (months IN (1, 12)),
  currency char(3) NOT NULL DEFAULT 'NGN',
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plan_code, months, currency)
);

-- A person's My Books plan when staff chose one; no row means the default plan.
CREATE TABLE user_plans (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  plan_code varchar(32) NOT NULL REFERENCES space_plans(code),
  changed_by_staff_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The pilot switch for one person. No row: off.
CREATE TABLE user_features (
  user_id uuid NOT NULL REFERENCES users(id),
  feature varchar(32) NOT NULL CHECK (feature IN ('my_books', 'cooperatives')),
  enabled boolean NOT NULL,
  reason varchar(500) NOT NULL,
  changed_by_staff_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, feature)
);

-- How much of a daily limit is used, per person or per space, on the day in the space's or person's time zone.
CREATE TABLE usage_daily (
  scope varchar(8) NOT NULL CHECK (scope IN ('user', 'space')),
  scope_id uuid NOT NULL,
  day date NOT NULL,
  counter varchar(40) NOT NULL,
  count integer NOT NULL CHECK (count >= 0),
  PRIMARY KEY (scope, scope_id, day, counter)
);

-- Starting plans. Staff change every number and price in the Admin portal.
INSERT INTO space_plans (code, product, name, description, kind, limits, is_default) VALUES
  ('books_free', 'my_books', 'My Books Free', 'Personal books, free for now.', 'free',
   '{"books": 5, "records_per_day": 200, "records_per_book_per_day": 100, "receipt_scans_per_day": 20, "voice_records_per_day": 20, "confirmation_links_per_month": 30, "people_per_shared_book": 5, "storage_mb": 500}', true),
  ('groups_20', 'cooperatives', 'Group up to 20 members', NULL, 'paid',
   '{"members": 20, "collectors": 2, "receipt_scans_per_day": 20, "statement_links_per_month": 80, "storage_mb": 500}', false),
  ('groups_50', 'cooperatives', 'Group up to 50 members', NULL, 'paid',
   '{"members": 50, "collectors": 4, "receipt_scans_per_day": 40, "statement_links_per_month": 200, "storage_mb": 1000}', false),
  ('groups_100', 'cooperatives', 'Group up to 100 members', NULL, 'paid',
   '{"members": 100, "collectors": 8, "receipt_scans_per_day": 80, "statement_links_per_month": 400, "storage_mb": 2000}', false),
  ('groups_300', 'cooperatives', 'Group up to 300 members', NULL, 'paid',
   '{"members": 300, "collectors": 15, "receipt_scans_per_day": 150, "statement_links_per_month": 1200, "storage_mb": 5000}', false);
