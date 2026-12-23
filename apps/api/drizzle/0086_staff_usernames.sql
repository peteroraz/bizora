-- ADR-122: staff who sign in with a username, for staff with no email. Their username is name@business-handle; their
-- first password is temporary and must be changed at the first sign-in. A manager's new login, and a manager's
-- password reset, wait for the owner or an administrator to approve them.

ALTER TABLE users DROP CONSTRAINT users_kind_ck;
ALTER TABLE users ADD CONSTRAINT users_kind_ck CHECK (kind IN ('person', 'staff', 'username'));
ALTER TABLE users DROP CONSTRAINT users_person_email_ck;
ALTER TABLE users ADD CONSTRAINT users_person_email_ck CHECK (kind <> 'person' OR email IS NOT NULL);
-- PIN staff still have no email and no password; username logins have a password.
ALTER TABLE users DROP CONSTRAINT users_staff_no_credentials_ck;
ALTER TABLE users ADD CONSTRAINT users_staff_no_credentials_ck CHECK (kind <> 'staff' OR (email IS NULL AND password_hash IS NULL));

ALTER TABLE users ADD COLUMN username varchar(80);
ALTER TABLE users ADD COLUMN first_name varchar(60);
ALTER TABLE users ADD COLUMN surname varchar(60);
ALTER TABLE users ADD COLUMN phone_e164 varchar(20);
-- Set when a password was made for the person by someone else: they must choose their own before anything opens.
ALTER TABLE users ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN temporary_password_expires_at timestamptz;
CREATE UNIQUE INDEX users_username_idx ON users (username) WHERE username IS NOT NULL;
-- A username login has a username and no email; only they have one.
ALTER TABLE users ADD CONSTRAINT users_username_ck CHECK ((kind = 'username') = (username IS NOT NULL) AND (kind <> 'username' OR email IS NULL));

-- A small photo of the person, made small on the phone first.
CREATE TABLE user_photos (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  mime_type varchar(16) NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes bytea NOT NULL CHECK (octet_length(bytes) <= 204800),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A manager's new login or password reset, waiting for the owner or an administrator. A new login's membership is
-- 'PENDING' until approved; a reset's new password is kept here, and only replaces the old one once approved.
CREATE TABLE staff_login_requests (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES organizations (id),
  membership_id uuid NOT NULL,
  kind varchar(8) NOT NULL CHECK (kind IN ('create', 'reset')),
  password_hash varchar(255),
  status varchar(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REFUSED', 'CANCELLED')),
  requested_by uuid NOT NULL REFERENCES users (id),
  decided_by uuid REFERENCES users (id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES memberships (tenant_id, id),
  -- A waiting reset holds its new password; once answered, it is cleared.
  CHECK (status <> 'PENDING' OR kind = 'create' OR password_hash IS NOT NULL)
);
CREATE INDEX staff_login_requests_waiting_idx ON staff_login_requests (tenant_id, created_at) WHERE status = 'PENDING';
-- One waiting request a person at a time.
CREATE UNIQUE INDEX staff_login_requests_one_idx ON staff_login_requests (membership_id) WHERE status = 'PENDING';
