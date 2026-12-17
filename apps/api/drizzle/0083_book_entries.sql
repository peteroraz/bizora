-- ADR-114: My Books records. Never changed or deleted: a correction, removal or move is a cancelling record pointing
-- at the old one, plus a new record when there is one. Totals leave out both the cancelled record and its cancelling one.

CREATE TABLE book_entries (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  kind varchar(10) NOT NULL CHECK (kind IN ('in', 'out', 'lend', 'borrow', 'repay_in', 'repay_out')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency char(3) NOT NULL,
  occurred_at timestamptz NOT NULL,
  person_id uuid REFERENCES book_people(id),
  category_id uuid REFERENCES book_categories(id),
  note varchar(300),
  reference varchar(80),
  due_on date,
  settles_entry_id uuid REFERENCES book_entries(id),
  reverses_entry_id uuid REFERENCES book_entries(id),
  replaces_entry_id uuid REFERENCES book_entries(id),
  reason varchar(200),
  moved_to_space_id uuid REFERENCES spaces(id),
  moved_to_entry_id uuid,
  moved_from_space_id uuid REFERENCES spaces(id),
  moved_from_entry_id uuid,
  source varchar(12) NOT NULL DEFAULT 'typed' CHECK (source IN ('typed', 'receipt', 'voice', 'group_copy', 'moved')),
  request_sha256 char(64) NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind IN ('repay_in', 'repay_out')) = (settles_entry_id IS NOT NULL) OR reverses_entry_id IS NOT NULL),
  CHECK (due_on IS NULL OR kind IN ('lend', 'borrow')),
  CHECK (reverses_entry_id IS NULL OR replaces_entry_id IS NULL),
  CHECK ((moved_to_space_id IS NULL) = (moved_to_entry_id IS NULL)),
  CHECK ((moved_from_space_id IS NULL) = (moved_from_entry_id IS NULL))
);

-- A record is cancelled at most once, and replaced at most once.
CREATE UNIQUE INDEX book_entries_reverses_key ON book_entries (reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
CREATE UNIQUE INDEX book_entries_replaces_key ON book_entries (replaces_entry_id) WHERE replaces_entry_id IS NOT NULL;
CREATE INDEX book_entries_space_time_idx ON book_entries (space_id, occurred_at DESC, id DESC);
CREATE INDEX book_entries_settles_idx ON book_entries (settles_entry_id) WHERE settles_entry_id IS NOT NULL;
CREATE INDEX book_entries_person_idx ON book_entries (space_id, person_id);

CREATE OR REPLACE FUNCTION bukzora_book_entries_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Book records cannot be changed or deleted. Correct them with a new record instead.' USING ERRCODE = '55000'; END $$;
CREATE TRIGGER book_entries_immutable BEFORE UPDATE OR DELETE ON book_entries FOR EACH ROW EXECUTE FUNCTION bukzora_book_entries_immutable();

ALTER TABLE book_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY book_entries_in_space ON book_entries TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT ON book_entries TO bukzora_spaces;
