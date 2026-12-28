-- ADR-132: Cooperatives CO2, the group's members. A member is a name in the group's register, with or without a
-- Bukzora account (user_id is set when they link one, CO10). Members are never deleted: they leave, and their
-- records stay.
ALTER TABLE coop_groups ADD COLUMN keep_private_details boolean NOT NULL DEFAULT false;

CREATE TABLE coop_members (
  -- Can be made on the phone, so adding the same member twice adds them once.
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  member_no integer NOT NULL CHECK (member_no >= 1),
  name varchar(120) NOT NULL,
  -- E.164, as checked when added; null for a member with no phone.
  phone varchar(20),
  user_id uuid REFERENCES users(id),
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'left')),
  joined_on date NOT NULL,
  left_on date,
  -- Their own contribution, when it differs from the rules'.
  contribution_minor bigint CHECK (contribution_minor IS NULL OR contribution_minor > 0),
  -- Their place in a rotating group's payout order.
  payout_position integer CHECK (payout_position IS NULL OR payout_position BETWEEN 1 AND 1000),
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, member_no),
  CHECK ((status = 'left') = (left_on IS NOT NULL))
);
CREATE INDEX coop_members_space_idx ON coop_members (space_id, status, member_no);
CREATE INDEX coop_members_user_idx ON coop_members (user_id) WHERE user_id IS NOT NULL;

-- Next of kin, only where the group keeps private details; read by the owner and treasurer only.
CREATE TABLE coop_member_private (
  member_id uuid PRIMARY KEY REFERENCES coop_members(id),
  space_id uuid NOT NULL REFERENCES spaces(id),
  next_of_kin jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE coop_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE coop_member_private ENABLE ROW LEVEL SECURITY;
CREATE POLICY coop_members_in_space ON coop_members TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY coop_member_private_in_space ON coop_member_private TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT, UPDATE ON coop_members TO bukzora_spaces;
GRANT SELECT, INSERT, UPDATE ON coop_member_private TO bukzora_spaces;
