-- ADR-085: the support inbox. Traders report a problem or an idea from the app; each report opens a case that
-- Bizora staff work in the Admin portal. Staff can also open cases themselves (from a call or a WhatsApp chat),
-- keep notes on a business and tag it. Replies a trader should see go to them as a notification.

CREATE TABLE IF NOT EXISTS support_cases (
  id uuid PRIMARY KEY,
  number bigserial NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES organizations (id),
  title varchar(160) NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting', 'solved')),
  source varchar(10) NOT NULL CHECK (source IN ('report', 'staff')),
  owner_staff_id uuid REFERENCES admin_staff (id),
  opened_by_staff_id uuid REFERENCES admin_staff (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  solved_at timestamptz
);
CREATE INDEX IF NOT EXISTS support_cases_status_idx ON support_cases (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS support_cases_tenant_idx ON support_cases (tenant_id, updated_at DESC);

-- What the trader sent and what the app knew. A screenshot is optional, checked to be a real picture, and only
-- opened by staff who can act on cases (each look is in the Staff log).
CREATE TABLE IF NOT EXISTS support_reports (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  case_id uuid NOT NULL REFERENCES support_cases (id),
  membership_id uuid NOT NULL,
  user_id uuid NOT NULL,
  branch_id uuid,
  kind varchar(10) NOT NULL CHECK (kind IN ('problem', 'idea')),
  message text NOT NULL,
  page varchar(200),
  app_version varchar(40),
  user_agent varchar(300),
  online boolean,
  waiting_offline integer,
  support_code varchar(60),
  screenshot bytea,
  screenshot_type varchar(20),
  screenshot_bytes integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_reports_membership_fk FOREIGN KEY (tenant_id, membership_id) REFERENCES memberships (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS support_reports_case_idx ON support_reports (case_id, created_at);
CREATE INDEX IF NOT EXISTS support_reports_user_idx ON support_reports (tenant_id, user_id, created_at DESC);

-- Notes by Bizora staff, on a case or on a business. A reply (to_trader) is also shown to whoever reported the case.
CREATE TABLE IF NOT EXISTS support_notes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES organizations (id),
  case_id uuid REFERENCES support_cases (id),
  author_staff_id uuid NOT NULL REFERENCES admin_staff (id),
  body text NOT NULL,
  to_trader boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT to_trader OR case_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS support_notes_case_idx ON support_notes (case_id, created_at);
CREATE INDEX IF NOT EXISTS support_notes_tenant_idx ON support_notes (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS business_tags (
  tenant_id uuid NOT NULL REFERENCES organizations (id),
  tag varchar(40) NOT NULL,
  added_by uuid REFERENCES admin_staff (id),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, tag)
);
CREATE INDEX IF NOT EXISTS business_tags_tag_idx ON business_tags (tag);
