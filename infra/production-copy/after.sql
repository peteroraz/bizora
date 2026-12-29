-- ADR-138: after staging's data is in production. Runs as bizora_app. The grants to bukzora_spaces from every
-- migration are put in front of this by copy-staging-to-production.sh, so they hold whatever the export kept.

-- Everyone signs in once on the new address: their sign-ins and links belonged to the old one.
UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL;
UPDATE admin_sessions SET revoked_at = now() WHERE revoked_at IS NULL;
UPDATE auth_tokens SET expires_at = now() WHERE consumed_at IS NULL AND expires_at > now();

-- Fingerprint and face unlock are tied to the old address; people set them up again. PINs and passwords still work.
UPDATE user_passkeys SET removed_at = now() WHERE removed_at IS NULL;

-- Phone alerts were turned on for the old address's app; people turn them on again.
DELETE FROM push_subscriptions;
DELETE FROM account_push_subscriptions;

-- Groups stay off in production for now (Cooperatives is still being built).
UPDATE user_features SET enabled = false, reason = 'Production launch: groups are off for now (ADR-138)', updated_at = now() WHERE feature = 'cooperatives' AND enabled;
