-- ADR-130: people in My Books, with or without a business, can message Bukzora support from its Help screen. Their
-- case belongs to the person (user_id); a business's case to the business (tenant_id). Exactly one of the two.
ALTER TABLE support_cases ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE support_cases ADD COLUMN user_id uuid REFERENCES users (id);
ALTER TABLE support_cases ADD CONSTRAINT support_cases_owner_check CHECK ((tenant_id IS NULL) <> (user_id IS NULL));
CREATE INDEX support_cases_user_idx ON support_cases (user_id, updated_at DESC) WHERE user_id IS NOT NULL;

-- A person's report has no business and no membership; a business's has both.
ALTER TABLE support_reports ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE support_reports ALTER COLUMN membership_id DROP NOT NULL;
ALTER TABLE support_reports ADD CONSTRAINT support_reports_business_check CHECK ((tenant_id IS NULL) = (membership_id IS NULL));
CREATE INDEX support_reports_person_idx ON support_reports (user_id, created_at DESC) WHERE tenant_id IS NULL;

-- Notes on a person's case have no business; a note with no case is a note on a business.
ALTER TABLE support_notes ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE support_notes ADD CONSTRAINT support_notes_owner_check CHECK (tenant_id IS NOT NULL OR case_id IS NOT NULL);
