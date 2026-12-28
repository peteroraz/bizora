-- ADR-135: Cooperatives CO4, each group's own double-entry ledger. A group holds other people's money in several places
-- (the bank, the treasurer, each collector), and what members have saved must always equal what is held. Separate from
-- the business ledger: no group money can land in a business's books. Entries are balanced and unchanged, enforced by
-- the database; a mistake is undone by a reversing entry.

CREATE TABLE coop_accounts (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  -- bank, treasurer_cash, collector:<officer>, member:<member>, pot_payable, fees, penalties.
  code varchar(64) NOT NULL,
  type varchar(10) NOT NULL CHECK (type IN ('asset', 'liability', 'income', 'expense')),
  -- A collector's own account: the officer (space member) who holds the cash.
  officer_id uuid REFERENCES space_members(id),
  -- A member's savings account.
  member_id uuid REFERENCES coop_members(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, code)
);

CREATE TABLE coop_journal_entries (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES spaces(id),
  posted_on date NOT NULL,
  -- What it records: collection, handover, payout, withdrawal or charge, and that record's id.
  source_type varchar(16) NOT NULL CHECK (source_type IN ('collection', 'handover', 'payout', 'withdrawal', 'charge')),
  source_id uuid NOT NULL,
  memo varchar(200),
  reverses_entry_id uuid REFERENCES coop_journal_entries(id),
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- A record posts once, and is reversed at most once.
CREATE UNIQUE INDEX coop_journal_entries_source_once ON coop_journal_entries (space_id, source_type, source_id) WHERE reverses_entry_id IS NULL;
CREATE UNIQUE INDEX coop_journal_entries_reversed_once ON coop_journal_entries (reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;

CREATE TABLE coop_journal_lines (
  id uuid PRIMARY KEY,
  entry_id uuid NOT NULL REFERENCES coop_journal_entries(id),
  space_id uuid NOT NULL REFERENCES spaces(id),
  account_id uuid NOT NULL REFERENCES coop_accounts(id),
  -- Debit positive, credit negative; never 0.
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0)
);
CREATE INDEX coop_journal_lines_entry_idx ON coop_journal_lines (entry_id);
CREATE INDEX coop_journal_lines_account_idx ON coop_journal_lines (space_id, account_id);

-- Balanced: at least two lines that add up to 0, all in the entry's group and on the group's own accounts. Checked at
-- the end of the save, once every line is in.
CREATE OR REPLACE FUNCTION bukzora_coop_assert_entry_balanced(target uuid) RETURNS void LANGUAGE plpgsql AS $$ DECLARE total bigint; line_count integer; strays integer; BEGIN SELECT coalesce(sum(l.amount_minor), 0), count(*) INTO total, line_count FROM coop_journal_lines l WHERE l.entry_id = target; SELECT count(*) INTO strays FROM coop_journal_lines l JOIN coop_journal_entries e ON e.id = l.entry_id LEFT JOIN coop_accounts a ON a.id = l.account_id AND a.space_id = e.space_id WHERE l.entry_id = target AND (l.space_id <> e.space_id OR a.id IS NULL); IF line_count < 2 OR total <> 0 OR strays > 0 THEN RAISE EXCEPTION 'Group journal entry % is not balanced or not in one group: total %, lines %, outside %', target, total, line_count, strays USING ERRCODE = '23514'; END IF; END $$;
CREATE OR REPLACE FUNCTION bukzora_coop_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM bukzora_coop_assert_entry_balanced(NEW.id); RETURN NULL; END $$;
CREATE OR REPLACE FUNCTION bukzora_coop_line_balanced() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM bukzora_coop_assert_entry_balanced(NEW.entry_id); RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER coop_journal_entries_balanced AFTER INSERT ON coop_journal_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bukzora_coop_entry_balanced();
CREATE CONSTRAINT TRIGGER coop_journal_lines_balanced AFTER INSERT ON coop_journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bukzora_coop_line_balanced();

CREATE OR REPLACE FUNCTION bukzora_coop_journal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Group journal entries cannot be changed or deleted. Post a reversing entry instead.' USING ERRCODE = '55000'; END $$;
CREATE TRIGGER coop_journal_entries_immutable BEFORE UPDATE OR DELETE ON coop_journal_entries FOR EACH ROW EXECUTE FUNCTION bukzora_coop_journal_immutable();
CREATE TRIGGER coop_journal_lines_immutable BEFORE UPDATE OR DELETE ON coop_journal_lines FOR EACH ROW EXECUTE FUNCTION bukzora_coop_journal_immutable();
CREATE TRIGGER coop_accounts_immutable BEFORE UPDATE OR DELETE ON coop_accounts FOR EACH ROW EXECUTE FUNCTION bukzora_coop_journal_immutable();

ALTER TABLE coop_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE coop_journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE coop_journal_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY coop_accounts_in_space ON coop_accounts TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY coop_journal_entries_in_space ON coop_journal_entries TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
CREATE POLICY coop_journal_lines_in_space ON coop_journal_lines TO bukzora_spaces USING (space_id = bukzora_space_id()) WITH CHECK (space_id = bukzora_space_id());
GRANT SELECT, INSERT ON coop_accounts TO bukzora_spaces;
GRANT SELECT, INSERT ON coop_journal_entries TO bukzora_spaces;
GRANT SELECT, INSERT ON coop_journal_lines TO bukzora_spaces;
