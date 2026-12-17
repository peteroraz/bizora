-- ADR-111: confirmation links. The recipient of a payment answers by link; the answer, what they saw and the device
-- they answered from are kept as the recipient's acknowledgement. Space tables: row-level security as in ADR-107.

CREATE TABLE confirmation_requests (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  entity_type varchar(32) NOT NULL,
  entity_id uuid NOT NULL,
  token_hash char(64) NOT NULL UNIQUE,
  snapshot jsonb NOT NULL,
  snapshot_sha256 char(64) NOT NULL,
  evidence_id uuid REFERENCES evidence_files(id),
  status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'answered', 'revoked', 'frozen')),
  expires_at timestamptz NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  frozen_at timestamptz
);

CREATE INDEX confirmation_requests_entity_idx ON confirmation_requests (space_id, entity_type, entity_id, created_at DESC);

CREATE TABLE confirmation_answers (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE REFERENCES confirmation_requests(id),
  space_id uuid NOT NULL REFERENCES spaces(id),
  answer varchar(20) NOT NULL CHECK (answer IN ('received', 'not_received', 'different_amount', 'other')),
  amount_minor bigint CHECK (amount_minor IS NULL OR amount_minor > 0),
  note varchar(500),
  typed_name varchar(120),
  snapshot_sha256 char(64) NOT NULL,
  signed_in_user_id uuid REFERENCES users(id),
  evidence_level varchar(12) NOT NULL CHECK (evidence_level IN ('link', 'signed_in')),
  answered_at timestamptz NOT NULL DEFAULT now()
);

-- Kept apart so it can follow its own retention schedule (document 5 of the plan).
CREATE TABLE confirmation_devices (
  answer_id uuid PRIMARY KEY REFERENCES confirmation_answers(id),
  space_id uuid NOT NULL REFERENCES spaces(id),
  ip varchar(45),
  ip_area varchar(120),
  user_agent varchar(512),
  client_hints jsonb,
  language varchar(120),
  time_zone varchar(64),
  screen varchar(20),
  seen_before_id varchar(64),
  gps_lat numeric(9, 6),
  gps_lng numeric(9, 6),
  gps_accuracy_m integer
);

CREATE INDEX confirmation_devices_seen_idx ON confirmation_devices (seen_before_id) WHERE seen_before_id IS NOT NULL;

-- Someone reported a link as suspicious. Read by Bukzora staff; the link is frozen at once.
CREATE TABLE link_reports (
  id uuid PRIMARY KEY,
  link_kind varchar(20) NOT NULL CHECK (link_kind IN ('confirmation')),
  link_id uuid NOT NULL,
  reason varchar(500) NOT NULL,
  ip varchar(45),
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_by_staff_id uuid,
  handled_at timestamptz
);

-- An answer is the recipient's word: it is never changed or removed.
CREATE OR REPLACE FUNCTION confirmation_answers_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'confirmation answers cannot be changed or deleted'; END $$;
CREATE TRIGGER confirmation_answers_no_change BEFORE UPDATE OR DELETE ON confirmation_answers FOR EACH ROW EXECUTE FUNCTION confirmation_answers_immutable();

ALTER TABLE confirmation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE confirmation_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE confirmation_devices ENABLE ROW LEVEL SECURITY;

CREATE POLICY confirmation_requests_in_space ON confirmation_requests TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY confirmation_answers_in_space ON confirmation_answers TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY confirmation_devices_in_space ON confirmation_devices TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());

GRANT SELECT, INSERT, UPDATE ON confirmation_requests TO bukzora_spaces;
GRANT SELECT, INSERT ON confirmation_answers, confirmation_devices TO bukzora_spaces;
