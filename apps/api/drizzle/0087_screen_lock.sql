-- ADR-125: the Bukzora screen lock. Every sign-in with an email, Google or a username locks after a few minutes
-- without a tap and opens again with the person's fingerprint or face (a passkey), their Bukzora PIN or their
-- password. Shop phones keep their own staff PIN lock (ADR-010).

-- A short PIN, kept only as an argon2id hash, used to open the screen lock. Not a password: it signs nobody in.
CREATE TABLE user_unlock_pins (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  pin_hash varchar(255) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Fingerprint or face: a passkey kept on the person's phone or computer. Bukzora keeps only its public key.
CREATE TABLE user_passkeys (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id),
  credential_id varchar(1024) NOT NULL UNIQUE,
  public_key bytea NOT NULL,
  counter bigint NOT NULL DEFAULT 0 CHECK (counter >= 0),
  transports varchar(120),
  -- What it is on, as the browser describes it ("Android phone, Chrome"), so the person can tell their devices apart.
  label varchar(120) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  removed_at timestamptz
);
CREATE INDEX user_passkeys_user_idx ON user_passkeys (user_id) WHERE removed_at IS NULL;

-- One row per sign-in (a session family, which renews its pass every 15 minutes): whether it is locked now, wrong
-- tries since it was last opened, when it was last opened, and the one challenge a passkey must answer. A sign-in
-- that moves into a workspace becomes a new family; its row is carried over, with when the sign-in really began.
CREATE TABLE sign_in_locks (
  family_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id),
  signed_in_at timestamptz,
  locked_at timestamptz,
  failures smallint NOT NULL DEFAULT 0 CHECK (failures >= 0),
  opened_at timestamptz,
  challenge varchar(128),
  challenge_expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sign_in_locks_user_idx ON sign_in_locks (user_id);

-- The business's rule: lock after this many minutes, and how everyone in it may open the lock. 'any' leaves the
-- choice to each person; 'passkey' requires fingerprint or face; 'pin' requires the Bukzora PIN. A password always
-- opens it, so nobody is shut out of their work by a phone without a fingerprint reader.
ALTER TABLE organizations ADD COLUMN screen_lock_minutes smallint NOT NULL DEFAULT 5 CHECK (screen_lock_minutes BETWEEN 1 AND 30);
ALTER TABLE organizations ADD COLUMN unlock_method varchar(8) NOT NULL DEFAULT 'any' CHECK (unlock_method IN ('any', 'passkey', 'pin'));
-- For sign-ins with no business (My Books): the person's own choice of minutes.
ALTER TABLE users ADD COLUMN screen_lock_minutes smallint CHECK (screen_lock_minutes BETWEEN 1 AND 30);
