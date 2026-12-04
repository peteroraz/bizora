-- ADR-088: asking to upgrade, Bizora's offer, Bizora's bank and receipt details.

-- An owner's request to upgrade or renew. One open request per business at a time.
CREATE TABLE plan_requests (
  id uuid PRIMARY KEY,
  number bigserial NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by_membership_id uuid REFERENCES memberships(id) ON DELETE SET NULL,
  requested_by_name varchar(160) NOT NULL,
  plan_code varchar(32) REFERENCES plans(code),
  months smallint,
  note varchar(500),
  status varchar(20) NOT NULL DEFAULT 'open',
  paid_note varchar(300),
  paid_claimed_at timestamptz,
  closed_reason varchar(500),
  closed_by_staff_id uuid REFERENCES admin_staff(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_requests_status_ck CHECK (status IN ('open', 'offered', 'paid_claimed', 'done', 'closed', 'cancelled')),
  CONSTRAINT plan_requests_months_ck CHECK (months IS NULL OR months IN (1, 3, 6, 12))
);
CREATE UNIQUE INDEX plan_requests_one_open_uq ON plan_requests (tenant_id) WHERE status IN ('open', 'offered', 'paid_claimed');
CREATE INDEX plan_requests_status_idx ON plan_requests (status, updated_at DESC);

-- Bizora's answer: a plan, a length and a price, valid until a day. A newer offer replaces the older one.
CREATE TABLE plan_offers (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES plan_requests(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plan_code varchar(32) NOT NULL REFERENCES plans(code),
  plan_name varchar(80) NOT NULL,
  months smallint NOT NULL,
  currency char(3) NOT NULL DEFAULT 'NGN',
  price_minor bigint NOT NULL,
  list_price_minor bigint,
  valid_until date NOT NULL,
  message varchar(500),
  created_by_staff_id uuid NOT NULL REFERENCES admin_staff(id),
  withdrawn_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_offers_months_ck CHECK (months IN (1, 3, 6, 12)),
  CONSTRAINT plan_offers_price_ck CHECK (price_minor > 0)
);
CREATE INDEX plan_offers_request_idx ON plan_offers (request_id, created_at DESC);

-- What Bizora prints on its receipts and shows owners to pay into. One row.
CREATE TABLE billing_settings (
  id smallint PRIMARY KEY DEFAULT 1,
  company_name varchar(160) NOT NULL DEFAULT 'Bizora',
  company_address varchar(300),
  company_contact varchar(200),
  bank_name varchar(120),
  account_name varchar(160),
  account_number varchar(20),
  payment_note varchar(300),
  updated_by_staff_id uuid REFERENCES admin_staff(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_settings_one_row_ck CHECK (id = 1)
);
INSERT INTO billing_settings (id) VALUES (1);
