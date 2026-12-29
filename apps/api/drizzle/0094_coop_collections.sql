-- ADR-136: Cooperatives CO5, recording contributions and checking them. A collector or the treasurer reports money a
-- member paid (also with no network); someone else checks it against the cash or the bank app and verifies or rejects
-- it. Only verified money counts: it pays the member's rounds, oldest first, and goes into the group's ledger (ADR-135).

CREATE TABLE coop_collections (
  -- Made on the phone, so a retry or an offline record sent twice is saved once.
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  member_id uuid NOT NULL REFERENCES coop_members(id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  method varchar(10) NOT NULL CHECK (method IN ('cash', 'transfer', 'pos')),
  received_on date NOT NULL,
  reference varchar(80),
  note varchar(200),
  -- Where the money is now: with the collector who took it, with the treasurer, or in the group's bank account.
  held_by varchar(10) NOT NULL CHECK (held_by IN ('collector', 'treasurer', 'bank')),
  holder_officer_id uuid REFERENCES space_members(id),
  request_hash char(64) NOT NULL,
  reported_by_user_id uuid NOT NULL REFERENCES users(id),
  reported_at timestamptz NOT NULL DEFAULT now(),
  status varchar(10) NOT NULL DEFAULT 'reported' CHECK (status IN ('reported', 'verified', 'rejected', 'reversed')),
  verified_by_user_id uuid REFERENCES users(id),
  verified_at timestamptz,
  rejected_by_user_id uuid REFERENCES users(id),
  rejected_at timestamptz,
  reject_reason varchar(200),
  -- Undoing a verified collection, with a reason; with two approvers for corrections, someone else completes it.
  reversal_requested_by_user_id uuid REFERENCES users(id),
  reversal_requested_at timestamptz,
  reversal_reason varchar(200),
  reversed_by_user_id uuid REFERENCES users(id),
  reversed_at timestamptz,
  CHECK (held_by <> 'collector' OR holder_officer_id IS NOT NULL),
  -- Nobody checks their own (owner's decision, 16 Dec).
  CHECK (verified_by_user_id IS NULL OR verified_by_user_id <> reported_by_user_id),
  CHECK (rejected_by_user_id IS NULL OR rejected_by_user_id <> reported_by_user_id),
  CHECK ((status IN ('verified', 'reversed')) = (verified_at IS NOT NULL)),
  CHECK ((status = 'rejected') = (rejected_at IS NOT NULL)),
  CHECK ((status = 'reversed') = (reversed_at IS NOT NULL))
);
CREATE INDEX coop_collections_status_idx ON coop_collections (space_id, status, reported_at);
CREATE INDEX coop_collections_member_idx ON coop_collections (space_id, member_id);

-- What was recorded never changes. Only the status moves forward: reported to verified or rejected; verified to reversed.
CREATE OR REPLACE FUNCTION bukzora_coop_collection_forward() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Collections cannot be deleted.' USING ERRCODE = '55000'; END IF; IF (NEW.id, NEW.space_id, NEW.member_id, NEW.amount_minor, NEW.method, NEW.received_on, NEW.reference, NEW.note, NEW.held_by, NEW.holder_officer_id, NEW.request_hash, NEW.reported_by_user_id, NEW.reported_at) IS DISTINCT FROM (OLD.id, OLD.space_id, OLD.member_id, OLD.amount_minor, OLD.method, OLD.received_on, OLD.reference, OLD.note, OLD.held_by, OLD.holder_officer_id, OLD.request_hash, OLD.reported_by_user_id, OLD.reported_at) THEN RAISE EXCEPTION 'What a collection recorded cannot be changed.' USING ERRCODE = '55000'; END IF; IF NOT ((OLD.status = NEW.status) OR (OLD.status = 'reported' AND NEW.status IN ('verified', 'rejected')) OR (OLD.status = 'verified' AND NEW.status = 'reversed')) THEN RAISE EXCEPTION 'A collection can''t go from % to %.', OLD.status, NEW.status USING ERRCODE = '55000'; END IF; IF OLD.status <> 'reported' AND (NEW.verified_by_user_id, NEW.verified_at, NEW.rejected_by_user_id, NEW.rejected_at, NEW.reject_reason) IS DISTINCT FROM (OLD.verified_by_user_id, OLD.verified_at, OLD.rejected_by_user_id, OLD.rejected_at, OLD.reject_reason) THEN RAISE EXCEPTION 'A checked collection keeps who checked it.' USING ERRCODE = '55000'; END IF; RETURN NEW; END $$;
CREATE TRIGGER coop_collections_forward BEFORE UPDATE OR DELETE ON coop_collections FOR EACH ROW EXECUTE FUNCTION bukzora_coop_collection_forward();

CREATE TABLE coop_allocations (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  collection_id uuid NOT NULL REFERENCES coop_collections(id),
  -- A round's charge it pays, or none for money paid ahead (an advance), used up as later rounds are made.
  obligation_id uuid REFERENCES coop_obligations(id),
  kind varchar(10) NOT NULL CHECK (kind IN ('round', 'advance')),
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  -- Undoing a collection: each of its allocations mirrored, once.
  reverses_allocation_id uuid REFERENCES coop_allocations(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'advance') = (obligation_id IS NULL))
);
CREATE INDEX coop_allocations_collection_idx ON coop_allocations (collection_id);
CREATE INDEX coop_allocations_obligation_idx ON coop_allocations (obligation_id);
CREATE UNIQUE INDEX coop_allocations_reversed_once ON coop_allocations (reverses_allocation_id) WHERE reverses_allocation_id IS NOT NULL;
CREATE TRIGGER coop_allocations_immutable BEFORE UPDATE OR DELETE ON coop_allocations FOR EACH ROW EXECUTE FUNCTION bukzora_coop_rounds_immutable();

ALTER TABLE coop_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE coop_allocations ENABLE ROW LEVEL SECURITY;
CREATE POLICY coop_collections_in_space ON coop_collections TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY coop_allocations_in_space ON coop_allocations TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT, UPDATE ON coop_collections TO bukzora_spaces;
GRANT SELECT, INSERT ON coop_allocations TO bukzora_spaces;
