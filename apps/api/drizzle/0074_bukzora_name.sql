-- ADR-104: Bizora is now called Bukzora. This changes the stored text people read; internal names (cookies, keys,
-- notification kinds, database and service names) stay as they were.

-- Ability descriptions shown when roles are set up.
UPDATE permissions SET description = replace(description, 'Bizora', 'Bukzora') WHERE description LIKE '%Bizora%';

-- Plan descriptions shown to owners (staff can edit them; only the old name changes).
UPDATE plans SET description = replace(description, 'Bizora', 'Bukzora'), updated_at = now() WHERE description LIKE '%Bizora%';

-- The name on Bukzora's own receipts and payment details, unless staff already set a different one.
ALTER TABLE billing_settings ALTER COLUMN company_name SET DEFAULT 'Bukzora';
UPDATE billing_settings SET company_name = 'Bukzora' WHERE company_name = 'Bizora';

-- Payment conditions and refund policy: a version is never changed, so the newest one is copied into a new version
-- with the new name. Offers already sent keep the version the owner saw and accepted.
INSERT INTO billing_terms (version, payment_conditions, refund_policy, reason)
SELECT version + 1,
       replace(payment_conditions, 'Bizora', 'Bukzora'),
       replace(refund_policy, 'Bizora', 'Bukzora'),
       'Bizora is now called Bukzora (ADR-104). Nothing else changed.'
FROM billing_terms
WHERE version = (SELECT max(version) FROM billing_terms)
  AND (payment_conditions LIKE '%Bizora%' OR refund_policy LIKE '%Bizora%');

-- "bukzora" is now one of Bukzora's own link names. A business that already has it, or one starting "bukzora-",
-- gets "shop" in its place and a short piece of its company id, the same way clashes were settled in migration 0024.
UPDATE organizations
SET handle = left('shop' || substr(handle, 8), 33) || '-' || left(replace(id::text, '-', ''), 6)
WHERE handle = 'bukzora' OR handle LIKE 'bukzora-%';
