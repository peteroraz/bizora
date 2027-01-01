-- ADR-141: Cooperatives CO6, hand-overs. A collector hands the cash they hold to the treasurer or pays it into the
-- group's bank account, or the treasurer pays their cash into the bank. Whoever handed it over records it (also with
-- no network); someone else confirms it, and only then does it move the money in the group's ledger (ADR-135).

CREATE TABLE coop_handovers (
  -- Made on the phone, so a retry or an offline record sent twice is saved once.
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  from_place varchar(10) NOT NULL CHECK (from_place IN ('collector', 'treasurer')),
  -- The collector whose cash it was; none for the treasurer's cash.
  from_officer_id uuid REFERENCES space_members(id),
  to_place varchar(10) NOT NULL CHECK (to_place IN ('treasurer', 'bank')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  handed_on date NOT NULL,
  reference varchar(80),
  note varchar(200),
  request_hash char(64) NOT NULL,
  reported_by_user_id uuid NOT NULL REFERENCES users(id),
  reported_at timestamptz NOT NULL DEFAULT now(),
  status varchar(10) NOT NULL DEFAULT 'reported' CHECK (status IN ('reported', 'confirmed', 'rejected', 'reversed')),
  confirmed_by_user_id uuid REFERENCES users(id),
  confirmed_at timestamptz,
  rejected_by_user_id uuid REFERENCES users(id),
  rejected_at timestamptz,
  reject_reason varchar(200),
  reversal_requested_by_user_id uuid REFERENCES users(id),
  reversal_requested_at timestamptz,
  reversal_reason varchar(200),
  reversed_by_user_id uuid REFERENCES users(id),
  reversed_at timestamptz,
  CHECK ((from_place = 'collector') = (from_officer_id IS NOT NULL)),
  CHECK (from_place = 'collector' OR to_place = 'bank'),
  -- Confirmed by someone other than whoever recorded it.
  CHECK (confirmed_by_user_id IS NULL OR confirmed_by_user_id <> reported_by_user_id),
  CHECK (rejected_by_user_id IS NULL OR rejected_by_user_id <> reported_by_user_id),
  CHECK ((status IN ('confirmed', 'reversed')) = (confirmed_at IS NOT NULL)),
  CHECK ((status = 'rejected') = (rejected_at IS NOT NULL)),
  CHECK ((status = 'reversed') = (reversed_at IS NOT NULL))
);
CREATE INDEX coop_handovers_status_idx ON coop_handovers (space_id, status, reported_at);
CREATE INDEX coop_handovers_officer_idx ON coop_handovers (space_id, from_officer_id);

-- What was recorded never changes. Only the status moves forward: reported to confirmed or rejected; confirmed to reversed.
CREATE OR REPLACE FUNCTION bukzora_coop_handover_forward() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Hand-overs cannot be deleted.' USING ERRCODE = '55000'; END IF; IF (NEW.id, NEW.space_id, NEW.from_place, NEW.from_officer_id, NEW.to_place, NEW.amount_minor, NEW.handed_on, NEW.reference, NEW.note, NEW.request_hash, NEW.reported_by_user_id, NEW.reported_at) IS DISTINCT FROM (OLD.id, OLD.space_id, OLD.from_place, OLD.from_officer_id, OLD.to_place, OLD.amount_minor, OLD.handed_on, OLD.reference, OLD.note, OLD.request_hash, OLD.reported_by_user_id, OLD.reported_at) THEN RAISE EXCEPTION 'What a hand-over recorded cannot be changed.' USING ERRCODE = '55000'; END IF; IF NOT ((OLD.status = NEW.status) OR (OLD.status = 'reported' AND NEW.status IN ('confirmed', 'rejected')) OR (OLD.status = 'confirmed' AND NEW.status = 'reversed')) THEN RAISE EXCEPTION 'A hand-over can''t go from % to %.', OLD.status, NEW.status USING ERRCODE = '55000'; END IF; IF OLD.status <> 'reported' AND (NEW.confirmed_by_user_id, NEW.confirmed_at, NEW.rejected_by_user_id, NEW.rejected_at, NEW.reject_reason) IS DISTINCT FROM (OLD.confirmed_by_user_id, OLD.confirmed_at, OLD.rejected_by_user_id, OLD.rejected_at, OLD.reject_reason) THEN RAISE EXCEPTION 'A checked hand-over keeps who checked it.' USING ERRCODE = '55000'; END IF; RETURN NEW; END $$;
CREATE TRIGGER coop_handovers_forward BEFORE UPDATE OR DELETE ON coop_handovers FOR EACH ROW EXECUTE FUNCTION bukzora_coop_handover_forward();

ALTER TABLE coop_handovers ENABLE ROW LEVEL SECURITY;
CREATE POLICY coop_handovers_in_space ON coop_handovers TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT, UPDATE ON coop_handovers TO bukzora_spaces;
