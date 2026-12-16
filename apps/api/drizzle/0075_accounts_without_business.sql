-- ADR-106: a person can have a Bukzora account without a business (for My Books and Cooperatives).
-- What they said they wanted first when they signed up. Null for everyone who signed up before this.
ALTER TABLE users ADD COLUMN signup_intent varchar(16);
ALTER TABLE users ADD CONSTRAINT users_signup_intent_ck CHECK (signup_intent IS NULL OR signup_intent IN ('business', 'my_books', 'groups'));
