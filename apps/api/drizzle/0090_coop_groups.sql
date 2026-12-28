-- ADR-131: Bukzora Cooperatives, CO1. A group is a space (ADR-107) of kind 'group', with a profile and versioned
-- rules. Space tables: row-level security as in ADR-107.

CREATE TABLE coop_groups (
  space_id uuid PRIMARY KEY REFERENCES spaces(id),
  kind varchar(10) NOT NULL CHECK (kind IN ('rotating', 'savings')),
  label varchar(16) NOT NULL CHECK (label IN ('ajo', 'esusu', 'adashe', 'alajo', 'thrift', 'cooperative', 'welfare', 'other')),
  description varchar(300),
  state varchar(60),
  area varchar(120),
  contact_name varchar(120),
  contact_phone varchar(32),
  registration_no varchar(60),
  -- Whether members with accounts see each other's names (CO10); off unless the group turns it on.
  show_member_names boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The rules, as versions that apply from a date. Never changed or deleted: a change is a new version, and past
-- rounds keep the version they ran under (CO3).
CREATE TABLE coop_rule_versions (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  version integer NOT NULL CHECK (version >= 1),
  effective_from date NOT NULL,
  rules jsonb NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, version)
);
CREATE INDEX coop_rule_versions_space_idx ON coop_rule_versions (space_id, effective_from DESC);

CREATE OR REPLACE FUNCTION bukzora_coop_rule_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Group rules cannot be changed or deleted. Save a new version from a date instead.' USING ERRCODE = '55000'; END $$;
CREATE TRIGGER coop_rule_versions_immutable BEFORE UPDATE OR DELETE ON coop_rule_versions FOR EACH ROW EXECUTE FUNCTION bukzora_coop_rule_versions_immutable();

ALTER TABLE coop_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE coop_rule_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY coop_groups_in_space ON coop_groups TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY coop_rule_versions_in_space ON coop_rule_versions TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT, UPDATE ON coop_groups TO bukzora_spaces;
GRANT SELECT, INSERT ON coop_rule_versions TO bukzora_spaces;
