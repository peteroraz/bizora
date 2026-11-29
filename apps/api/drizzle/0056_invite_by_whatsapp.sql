-- Staff can be invited by WhatsApp number as well as email (ADR-077). A WhatsApp invitation has no email until the
-- person accepts it and chooses the email they will sign in with.
ALTER TABLE invitations ALTER COLUMN email DROP NOT NULL;
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS phone_e164 varchar(20);
ALTER TABLE invitations DROP CONSTRAINT IF EXISTS invitations_contact_ck;
ALTER TABLE invitations ADD CONSTRAINT invitations_contact_ck CHECK (email IS NOT NULL OR phone_e164 IS NOT NULL);
CREATE INDEX IF NOT EXISTS invitations_phone_idx ON invitations (tenant_id, phone_e164) WHERE phone_e164 IS NOT NULL;
