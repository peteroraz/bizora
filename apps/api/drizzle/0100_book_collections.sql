-- ADR-143: My Books collections. A list of the book's people, kept and used again; a collection from a list (rent,
-- dues, a levy), fixed or any amount, once, monthly or yearly; a round for each month or year; a line for each person
-- in a round. Payments are ordinary Money in records (book_entries) that name the line they pay.

CREATE TABLE book_lists (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  name varchar(80) NOT NULL,
  archived boolean NOT NULL DEFAULT false,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX book_lists_space_idx ON book_lists (space_id);

CREATE TABLE book_list_people (
  list_id uuid NOT NULL REFERENCES book_lists(id),
  person_id uuid NOT NULL REFERENCES book_people(id),
  space_id uuid NOT NULL REFERENCES spaces(id),
  position integer NOT NULL DEFAULT 0,
  added_at timestamptz NOT NULL DEFAULT now(),
  -- Taken off the list: kept, so past rounds still know who was on it.
  removed_at timestamptz,
  PRIMARY KEY (list_id, person_id)
);
CREATE INDEX book_list_people_space_idx ON book_list_people (space_id, list_id);

CREATE TABLE book_collections (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  list_id uuid NOT NULL REFERENCES book_lists(id),
  name varchar(80) NOT NULL,
  -- Each person's amount; none for "any amount".
  amount_minor bigint CHECK (amount_minor IS NULL OR amount_minor > 0),
  repeat varchar(8) NOT NULL CHECK (repeat IN ('once', 'monthly', 'yearly')),
  starts_on date NOT NULL,
  category_id uuid REFERENCES book_categories(id),
  closed_at timestamptz,
  request_hash char(64) NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX book_collections_space_idx ON book_collections (space_id);

CREATE TABLE book_collection_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces(id),
  collection_id uuid NOT NULL REFERENCES book_collections(id),
  starts_on date NOT NULL,
  ends_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (collection_id, starts_on),
  CHECK (ends_on IS NULL OR ends_on >= starts_on)
);

CREATE TABLE book_collection_dues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces(id),
  period_id uuid NOT NULL REFERENCES book_collection_periods(id),
  person_id uuid NOT NULL REFERENCES book_people(id),
  -- What this person owes this round; none for "any amount".
  amount_minor bigint CHECK (amount_minor IS NULL OR amount_minor > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period_id, person_id)
);
CREATE INDEX book_collection_dues_space_idx ON book_collection_dues (space_id, period_id);

-- A Money in record that pays a person's line. Set when the record is made; records never change after (ADR-114).
ALTER TABLE book_entries ADD COLUMN collection_due_id uuid REFERENCES book_collection_dues(id);
ALTER TABLE book_entries ADD CONSTRAINT book_entries_collection_in CHECK (collection_due_id IS NULL OR kind = 'in' OR reverses_entry_id IS NOT NULL);
CREATE INDEX book_entries_collection_due_idx ON book_entries (collection_due_id) WHERE collection_due_id IS NOT NULL;

ALTER TABLE book_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_list_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_collection_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_collection_dues ENABLE ROW LEVEL SECURITY;
CREATE POLICY book_lists_in_space ON book_lists TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY book_list_people_in_space ON book_list_people TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY book_collections_in_space ON book_collections TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY book_collection_periods_in_space ON book_collection_periods TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY book_collection_dues_in_space ON book_collection_dues TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT, UPDATE ON book_lists, book_list_people, book_collections, book_collection_periods, book_collection_dues TO bukzora_spaces;
-- An unpaid line leaves the round now when its person leaves the list; a paid one can't (the records point at it).
GRANT DELETE ON book_collection_dues TO bukzora_spaces;
