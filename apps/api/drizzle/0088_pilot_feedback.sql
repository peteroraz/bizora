-- ADR-129: the short question in My Books at week 2 and week 4 of the pilot (plan 6.2, "Feedback"). One answer per
-- person, product and week; "skipped" when they chose Not now, so they are not asked again. Only Bukzora staff read
-- the comments, in Admin › Pilot measures, and the question says so.
CREATE TABLE pilot_feedback (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  product varchar(16) NOT NULL CHECK (product IN ('my_books', 'cooperatives')),
  week smallint NOT NULL CHECK (week IN (2, 4)),
  answer varchar(10) NOT NULL CHECK (answer IN ('very', 'somewhat', 'not_yet', 'skipped')),
  comment text CHECK (comment IS NULL OR char_length(comment) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, product, week)
);
CREATE INDEX pilot_feedback_product_idx ON pilot_feedback (product, created_at DESC);
