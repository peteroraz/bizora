-- ADR-107: spaces (a personal book or a group), their members and invite links.
-- Space records are also protected by row-level security: the app works inside a space as the role bukzora_spaces,
-- which is not the tables' owner, so the policies below apply to it. The owner role still reads across spaces on the
-- few named paths that must (the space guard's membership check, listing a person's spaces, opening an invite).

DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bukzora_spaces') THEN CREATE ROLE bukzora_spaces NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$;

GRANT bukzora_spaces TO CURRENT_USER;

-- The space the current transaction works in; null when none is set, so nothing matches.
CREATE OR REPLACE FUNCTION bukzora_space_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.space_id', true), '')::uuid $$;

CREATE TABLE spaces (
  id uuid PRIMARY KEY,
  kind varchar(8) NOT NULL CHECK (kind IN ('book', 'group')),
  name varchar(120) NOT NULL,
  currency char(3) NOT NULL,
  time_zone varchar(64) NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'closed')),
  owner_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE space_members (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role varchar(24) NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  invited_by_user_id uuid REFERENCES users(id),
  joined_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  removed_by_user_id uuid REFERENCES users(id),
  UNIQUE (space_id, user_id)
);

CREATE INDEX space_members_user_idx ON space_members (user_id, status);

CREATE TABLE space_invites (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  role varchar(24) NOT NULL,
  email varchar(320),
  token_hash char(64) NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_by_user_id uuid REFERENCES users(id),
  accepted_at timestamptz,
  revoked_at timestamptz
);

CREATE INDEX space_invites_space_idx ON space_invites (space_id, created_at DESC);

ALTER TABLE spaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_invites ENABLE ROW LEVEL SECURITY;

CREATE POLICY spaces_in_space ON spaces TO bukzora_spaces USING (id = bukzora_space_id()) WITH CHECK (id = bukzora_space_id());
CREATE POLICY space_members_in_space ON space_members TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY space_invites_in_space ON space_invites TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());

GRANT SELECT, INSERT, UPDATE ON spaces, space_members, space_invites TO bukzora_spaces;
-- Users are read for names only.
GRANT SELECT (id, display_name, email) ON users TO bukzora_spaces;

-- Audit events can name the space they happened in.
ALTER TABLE audit_events ADD COLUMN space_id uuid;
CREATE INDEX audit_events_space_idx ON audit_events (space_id, created_at) WHERE space_id IS NOT NULL;
