-- ADR-138: before staging's data goes into production. Runs as bizora_app, in production's empty database.
-- Stops the copy if production already has tables: it only ever goes into an empty database.
DO $$ BEGIN IF to_regclass('public.schema_migrations') IS NOT NULL THEN RAISE EXCEPTION 'Production already has tables. The copy only goes into an empty database.'; END IF; END $$;
-- The role book and group data is read through (ADR-107). Cloud SQL's import needs it to exist first.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bukzora_spaces') THEN CREATE ROLE bukzora_spaces NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$;
GRANT bukzora_spaces TO CURRENT_USER;
