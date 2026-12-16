-- ADR-109: evidence files (originals in the private bucket), where each is used, and what was read from it.
-- Space tables: row-level security as in ADR-107.

CREATE TABLE evidence_files (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  sha256 char(64) NOT NULL,
  content_type varchar(40) NOT NULL,
  bytes integer NOT NULL CHECK (bytes > 0 AND bytes <= 10485760),
  original_name varchar(200),
  object_name varchar(200) NOT NULL,
  uploaded_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (space_id, sha256)
);

CREATE TABLE evidence_links (
  evidence_id uuid NOT NULL REFERENCES evidence_files(id),
  space_id uuid NOT NULL REFERENCES spaces(id),
  entity_type varchar(32) NOT NULL,
  entity_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (evidence_id, entity_type, entity_id)
);

CREATE INDEX evidence_links_entity_idx ON evidence_links (space_id, entity_type, entity_id);

CREATE TABLE evidence_extractions (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  evidence_id uuid NOT NULL REFERENCES evidence_files(id),
  target varchar(32) NOT NULL CHECK (target IN ('transfer_receipt')),
  model varchar(80) NOT NULL,
  fields jsonb NOT NULL,
  tokens_in integer NOT NULL DEFAULT 0,
  tokens_out integer NOT NULL DEFAULT 0,
  accepted_fields jsonb,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX evidence_extractions_evidence_idx ON evidence_extractions (space_id, evidence_id, created_at DESC);

ALTER TABLE evidence_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_extractions ENABLE ROW LEVEL SECURITY;

CREATE POLICY evidence_files_in_space ON evidence_files TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY evidence_links_in_space ON evidence_links TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY evidence_extractions_in_space ON evidence_extractions TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());

GRANT SELECT, INSERT, UPDATE ON evidence_files, evidence_links, evidence_extractions TO bukzora_spaces;
