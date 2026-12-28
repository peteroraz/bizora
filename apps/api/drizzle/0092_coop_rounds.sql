-- ADR-134: Cooperatives CO3, rounds and what each member owes. A round is made on its due date (by the daily job, or
-- when the group is opened), with what each member then owes. Both are kept unchanged: a cancelled charge is a new row
-- with the opposite amount. What is owed is worked out from these and the money received (CO5), never typed in.

-- Bukzora counts rounds from this day: the group's first round, or a month before the group was started on Bukzora
-- if its first round was earlier. Older rounds were settled before Bukzora.
ALTER TABLE coop_groups ADD COLUMN rounds_from date;
UPDATE coop_groups g SET rounds_from = greatest(
  (SELECT (r.rules->>'startOn')::date FROM coop_rule_versions r WHERE r.space_id = g.space_id AND r.version = 1),
  (SELECT (s.created_at AT TIME ZONE s.time_zone)::date FROM spaces s WHERE s.id = g.space_id) - 31
);
UPDATE coop_groups SET rounds_from = (created_at AT TIME ZONE 'UTC')::date WHERE rounds_from IS NULL;
ALTER TABLE coop_groups ALTER COLUMN rounds_from SET NOT NULL;

CREATE TABLE coop_rounds (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  -- Counted from the group's first round, so it matches what members call it.
  number integer NOT NULL CHECK (number >= 1),
  due_on date NOT NULL,
  -- The rules it runs under.
  rule_version_id uuid NOT NULL REFERENCES coop_rule_versions(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, number),
  UNIQUE (space_id, due_on)
);

CREATE TABLE coop_obligations (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  round_id uuid NOT NULL REFERENCES coop_rounds(id),
  member_id uuid NOT NULL REFERENCES coop_members(id),
  -- Penalties and fees come later as their own kinds (CO5, CO9).
  kind varchar(16) NOT NULL DEFAULT 'contribution' CHECK (kind IN ('contribution')),
  amount_minor bigint NOT NULL,
  -- A charge cancelled (the member had left by then): a new row with the opposite amount, pointing at it.
  cancels_obligation_id uuid REFERENCES coop_obligations(id),
  reason varchar(200),
  -- Null when made by Bukzora with the round.
  created_by_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((cancels_obligation_id IS NULL AND amount_minor > 0) OR (cancels_obligation_id IS NOT NULL AND amount_minor < 0))
);
CREATE UNIQUE INDEX coop_obligations_once ON coop_obligations (round_id, member_id, kind) WHERE cancels_obligation_id IS NULL;
CREATE UNIQUE INDEX coop_obligations_cancelled_once ON coop_obligations (cancels_obligation_id) WHERE cancels_obligation_id IS NOT NULL;
CREATE INDEX coop_obligations_member_idx ON coop_obligations (space_id, member_id);

CREATE OR REPLACE FUNCTION bukzora_coop_rounds_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Rounds and what members owe cannot be changed or deleted. Add a cancelling row instead.' USING ERRCODE = '55000'; END $$;
CREATE TRIGGER coop_rounds_immutable BEFORE UPDATE OR DELETE ON coop_rounds FOR EACH ROW EXECUTE FUNCTION bukzora_coop_rounds_immutable();
CREATE TRIGGER coop_obligations_immutable BEFORE UPDATE OR DELETE ON coop_obligations FOR EACH ROW EXECUTE FUNCTION bukzora_coop_rounds_immutable();

ALTER TABLE coop_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE coop_obligations ENABLE ROW LEVEL SECURITY;
CREATE POLICY coop_rounds_in_space ON coop_rounds TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY coop_obligations_in_space ON coop_obligations TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT ON coop_rounds TO bukzora_spaces;
GRANT SELECT, INSERT ON coop_obligations TO bukzora_spaces;
