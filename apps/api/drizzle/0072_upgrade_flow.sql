-- ADR-097: the upgrade request as one controlled process. The owner's request keeps its price; the offer is exactly
-- that; the owner accepts a version of Bizora's payment conditions and refund policy, then sends what they paid with
-- evidence; one staff member records the payment, another switches the plan on. Every step is on the request's
-- timeline, and staff are told in the Admin portal.

-- A read-only Auditor in the Admin portal.
ALTER TABLE admin_staff DROP CONSTRAINT IF EXISTS admin_staff_roles_ck;
ALTER TABLE admin_staff ADD CONSTRAINT admin_staff_roles_ck CHECK (roles <@ ARRAY['super_admin', 'support', 'operations', 'finance', 'viewer', 'auditor']::text[]);

-- Bizora's payment conditions and refund policy for plans. Never changed: each change is a new version.
CREATE TABLE IF NOT EXISTS billing_terms (
  version integer PRIMARY KEY,
  payment_conditions text NOT NULL,
  refund_policy text NOT NULL,
  reason varchar(300) NOT NULL,
  created_by_staff_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_terms_version_ck CHECK (version >= 1)
);

INSERT INTO billing_terms (version, payment_conditions, refund_policy, reason) VALUES (1,
$conditions$- Pay the exact amount in this offer, by bank transfer, into the account shown, before the offer ends.
- Put your request reference (for example R-1001) in the transfer's description, so Bizora can find your money.
- Then send Bizora what you paid, with a photo or PDF of the transfer receipt.
- Your plan is switched on after Bizora has seen the money in its account, usually within one working day. If you still have days left on a plan, the new plan starts the day after it ends.
- The price is for the plan and length in the offer. Your bank's own transfer charges are yours.
- Bizora never asks for your card, bank PIN, password or one-time code, and never asks you to pay into any other account. If anyone does, do not pay and tell Bizora support.$conditions$,
$refund$1. Before your plan starts. If you have paid and Bizora has not switched your plan on, you can ask for all your money back. Bizora returns it in full.
2. Paying the wrong amount. If you paid more than the offer, Bizora returns the extra, or keeps it towards your next plan if you ask. If you paid less, Bizora tells you: pay the rest, or ask for your money back.
3. The first 7 days. If, within 7 days of your plan starting, Bizora is not right for your business, you can ask for a full refund. This is once per business. Your business goes back to the Free plan, and your records stay.
4. After 7 days. Payments are not refunded after the first 7 days of a plan. Your plan stays on until its end date.
5. If Bizora lets you down. If Bizora is unavailable for more than 3 days in a row through its own fault, Bizora adds the lost days to your plan, or refunds them if you prefer.
6. Accounts closed for breaking the Terms of use are not refunded, except where the law says otherwise.
7. How to ask. In Bizora, open Help and tell Bizora support, with your request reference. Bizora answers within 2 working days. Money is returned to the account it came from, within 10 working days of Bizora agreeing.
8. Your rights. Nothing in this policy takes away rights you have under the law, including the Federal Competition and Consumer Protection Act.$refund$,
  'First version (draft for review, ADR-097)')
ON CONFLICT (version) DO NOTHING;

-- The request: what the owner asked, with the price it had then; what they accepted; where it stands.
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS plan_name varchar(80);
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS price_minor bigint;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS currency char(3) NOT NULL DEFAULT 'NGN';
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS terms_version integer;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS terms_accepted_by_membership_id uuid;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS terms_accepted_by_name varchar(160);
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS sent_back_reason varchar(300);
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS payment_id uuid;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS recorded_by_staff_id uuid;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS recorded_at timestamptz;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS confirmed_by_staff_id uuid;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
ALTER TABLE plan_requests ADD COLUMN IF NOT EXISTS subscription_id uuid;
ALTER TABLE plan_requests DROP CONSTRAINT IF EXISTS plan_requests_status_ck;
ALTER TABLE plan_requests ADD CONSTRAINT plan_requests_status_ck CHECK (status IN ('open', 'offered', 'paid_claimed', 'payment_recorded', 'done', 'closed', 'cancelled'));
ALTER TABLE plan_requests ADD CONSTRAINT plan_requests_price_ck CHECK (price_minor IS NULL OR price_minor > 0);
DROP INDEX IF EXISTS plan_requests_one_open_uq;
CREATE UNIQUE INDEX plan_requests_one_open_uq ON plan_requests (tenant_id) WHERE status IN ('open', 'offered', 'paid_claimed', 'payment_recorded');

-- The version of the conditions and policy shown with an offer.
ALTER TABLE plan_offers ADD COLUMN IF NOT EXISTS terms_version integer;

-- Each time the owner says what they paid, with the file; kept when sent back or rejected.
CREATE TABLE IF NOT EXISTS plan_request_evidence (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES plan_requests (id),
  tenant_id uuid NOT NULL,
  amount_minor bigint NOT NULL,
  currency char(3) NOT NULL DEFAULT 'NGN',
  method varchar(10) NOT NULL,
  paid_on date NOT NULL,
  reference varchar(120),
  note varchar(300),
  file bytea NOT NULL,
  file_type varchar(30) NOT NULL,
  submitted_by_membership_id uuid,
  submitted_by_name varchar(160) NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  -- waiting for Bizora; sent back to the owner; recorded as a payment; or its recording was rejected.
  status varchar(12) NOT NULL DEFAULT 'waiting',
  payment_id uuid,
  CONSTRAINT plan_request_evidence_amount_ck CHECK (amount_minor > 0),
  CONSTRAINT plan_request_evidence_method_ck CHECK (method IN ('transfer', 'cash', 'pos', 'other')),
  CONSTRAINT plan_request_evidence_status_ck CHECK (status IN ('waiting', 'sent_back', 'recorded', 'rejected'))
);
CREATE INDEX IF NOT EXISTS plan_request_evidence_request_idx ON plan_request_evidence (request_id, submitted_at DESC);

-- Everything that happened to a request, by whom: the timeline auditors and super admins read.
CREATE TABLE IF NOT EXISTS plan_request_events (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES plan_requests (id),
  tenant_id uuid NOT NULL,
  action varchar(40) NOT NULL,
  actor_kind varchar(8) NOT NULL,
  actor_staff_id uuid,
  actor_membership_id uuid,
  actor_name varchar(160) NOT NULL,
  reason varchar(500),
  data jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_request_events_actor_ck CHECK (actor_kind IN ('owner', 'staff'))
);
CREATE INDEX IF NOT EXISTS plan_request_events_request_idx ON plan_request_events (request_id, created_at);

-- What Bizora staff are told in the Admin portal: new requests and payments to check.
CREATE TABLE IF NOT EXISTS admin_notifications (
  id uuid PRIMARY KEY,
  staff_id uuid NOT NULL REFERENCES admin_staff (id),
  kind varchar(40) NOT NULL,
  title varchar(200) NOT NULL,
  body varchar(1000) NOT NULL,
  link varchar(300) NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_notifications_staff_idx ON admin_notifications (staff_id, created_at DESC);
