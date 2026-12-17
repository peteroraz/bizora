-- ADR-113: My Books. A book is a space (ADR-107) with a type, what its total means, its categories and its people.
-- Space tables: row-level security as in ADR-107.

CREATE TABLE books (
  space_id uuid PRIMARY KEY REFERENCES spaces(id),
  book_type varchar(24) NOT NULL,
  total_meaning varchar(10) NOT NULL CHECK (total_meaning IN ('recorded', 'holding', 'owed')),
  description varchar(300),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE book_categories (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  name varchar(60) NOT NULL,
  direction varchar(4) NOT NULL CHECK (direction IN ('in', 'out', 'both')),
  archived boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX book_categories_space_idx ON book_categories (space_id, position);

-- The people money goes to or comes from, in one book. Not accounts: just names, with a phone if known.
CREATE TABLE book_people (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  name varchar(120) NOT NULL,
  phone varchar(32),
  note varchar(200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX book_people_space_idx ON book_people (space_id, lower(name));

ALTER TABLE books ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_people ENABLE ROW LEVEL SECURITY;

CREATE POLICY books_in_space ON books TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY book_categories_in_space ON book_categories TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY book_people_in_space ON book_people TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());

GRANT SELECT, INSERT, UPDATE ON books, book_categories, book_people TO bukzora_spaces;
