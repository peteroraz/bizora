-- ADR-137: Cooperatives, penalties as charges. When a round isn't paid by the end of the rules' days of grace, the
-- treasurer, the chairman or the owner adds the rules' penalty as its own charge, never by itself and never hidden in
-- the contribution. Money pays rounds first, then penalties, unless it was recorded for the penalty. A penalty is
-- waived with a reason (and a second officer when the rules want two for corrections); the charge itself stays.

ALTER TABLE coop_obligations DROP CONSTRAINT coop_obligations_kind_check;
ALTER TABLE coop_obligations ADD CONSTRAINT coop_obligations_kind_check CHECK (kind IN ('contribution', 'penalty'));

ALTER TABLE coop_allocations DROP CONSTRAINT coop_allocations_kind_check;
ALTER TABLE coop_allocations ADD CONSTRAINT coop_allocations_kind_check CHECK (kind IN ('round', 'penalty', 'advance'));

-- What the member said the money is for: their rounds (the usual), or the penalty they owe.
ALTER TABLE coop_collections ADD COLUMN pays varchar(10) NOT NULL DEFAULT 'rounds' CHECK (pays IN ('rounds', 'penalties'));

-- What a collection recorded never changes, now with what it pays.
CREATE OR REPLACE FUNCTION bukzora_coop_collection_forward() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Collections cannot be deleted.' USING ERRCODE = '55000'; END IF; IF (NEW.id, NEW.space_id, NEW.member_id, NEW.amount_minor, NEW.method, NEW.received_on, NEW.reference, NEW.note, NEW.held_by, NEW.holder_officer_id, NEW.request_hash, NEW.reported_by_user_id, NEW.reported_at, NEW.pays) IS DISTINCT FROM (OLD.id, OLD.space_id, OLD.member_id, OLD.amount_minor, OLD.method, OLD.received_on, OLD.reference, OLD.note, OLD.held_by, OLD.holder_officer_id, OLD.request_hash, OLD.reported_by_user_id, OLD.reported_at, OLD.pays) THEN RAISE EXCEPTION 'What a collection recorded cannot be changed.' USING ERRCODE = '55000'; END IF; IF NOT ((OLD.status = NEW.status) OR (OLD.status = 'reported' AND NEW.status IN ('verified', 'rejected')) OR (OLD.status = 'verified' AND NEW.status = 'reversed')) THEN RAISE EXCEPTION 'A collection can''t go from % to %.', OLD.status, NEW.status USING ERRCODE = '55000'; END IF; IF OLD.status <> 'reported' AND (NEW.verified_by_user_id, NEW.verified_at, NEW.rejected_by_user_id, NEW.rejected_at, NEW.reject_reason) IS DISTINCT FROM (OLD.verified_by_user_id, OLD.verified_at, OLD.rejected_by_user_id, OLD.rejected_at, OLD.reject_reason) THEN RAISE EXCEPTION 'A checked collection keeps who checked it.' USING ERRCODE = '55000'; END IF; RETURN NEW; END $$;

-- Waiving a penalty: asked with a reason, then waived (by a cancelling charge) or declined.
CREATE TABLE coop_waivers (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  obligation_id uuid NOT NULL REFERENCES coop_obligations(id),
  reason varchar(200) NOT NULL,
  requested_by_user_id uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  status varchar(10) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'waived', 'declined')),
  decided_by_user_id uuid REFERENCES users(id),
  decided_at timestamptz,
  -- The row that cancels what was still due on the penalty.
  cancel_obligation_id uuid REFERENCES coop_obligations(id),
  CHECK ((status = 'requested') = (decided_at IS NULL)),
  CHECK ((status = 'requested') = (decided_by_user_id IS NULL)),
  CHECK ((status = 'waived') = (cancel_obligation_id IS NOT NULL))
);
CREATE UNIQUE INDEX coop_waivers_open_once ON coop_waivers (obligation_id) WHERE status IN ('requested', 'waived');
CREATE INDEX coop_waivers_space_idx ON coop_waivers (space_id, status);

-- A waiver is never deleted, and only moves from asked to waived or declined.
CREATE OR REPLACE FUNCTION bukzora_coop_waiver_forward() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Waivers cannot be deleted.' USING ERRCODE = '55000'; END IF; IF (NEW.id, NEW.space_id, NEW.obligation_id, NEW.reason, NEW.requested_by_user_id, NEW.requested_at) IS DISTINCT FROM (OLD.id, OLD.space_id, OLD.obligation_id, OLD.reason, OLD.requested_by_user_id, OLD.requested_at) THEN RAISE EXCEPTION 'What a waiver asked cannot be changed.' USING ERRCODE = '55000'; END IF; IF OLD.status <> 'requested' OR NEW.status NOT IN ('waived', 'declined') THEN RAISE EXCEPTION 'A waiver can''t go from % to %.', OLD.status, NEW.status USING ERRCODE = '55000'; END IF; RETURN NEW; END $$;
CREATE TRIGGER coop_waivers_forward BEFORE UPDATE OR DELETE ON coop_waivers FOR EACH ROW EXECUTE FUNCTION bukzora_coop_waiver_forward();

ALTER TABLE coop_waivers ENABLE ROW LEVEL SECURITY;
CREATE POLICY coop_waivers_in_space ON coop_waivers TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT, UPDATE ON coop_waivers TO bukzora_spaces;
