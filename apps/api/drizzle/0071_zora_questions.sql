-- ADR-096: questions people asked Zora, Bizora's assistant, and how sure its answer was. Bizora staff use them to
-- see what Zora could not answer and to write better help. Kept 180 days.
CREATE TABLE IF NOT EXISTS zora_questions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role varchar(32),
  question varchar(300) NOT NULL,
  article_id varchar(80),
  confidence varchar(8) NOT NULL,
  page varchar(200),
  -- Set when the person says whether the answer helped; empty when they did not say.
  helpful boolean,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT zora_questions_confidence_ck CHECK (confidence IN ('sure', 'likely', 'unsure', 'none'))
);
CREATE INDEX IF NOT EXISTS zora_questions_recent_idx ON zora_questions (created_at DESC);
CREATE INDEX IF NOT EXISTS zora_questions_person_idx ON zora_questions (tenant_id, user_id, created_at DESC);
