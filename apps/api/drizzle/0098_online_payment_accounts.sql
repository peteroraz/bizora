-- ADR-142: the shop's official payment account, shown on the storefront before a customer opens WhatsApp, so a stranger
-- holding the shop's WhatsApp line can't send another account. Each set, change or removal is a new row: the first
-- shows at once, every later one waits 24 hours (shows_from), and a waiting one can be cancelled. Nothing is deleted
-- or rewritten, so what customers were shown on any day stays on record.

CREATE TABLE online_payment_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES organizations(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  -- A removal stops showing any account; it has no account details.
  removal boolean NOT NULL DEFAULT false,
  bank_name varchar(120),
  account_name varchar(160),
  account_number varchar(34),
  shows_from timestamptz NOT NULL,
  set_by_user_id uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by_user_id uuid REFERENCES users(id),
  CHECK (removal = (account_number IS NULL)),
  CHECK (removal OR (bank_name IS NOT NULL AND account_name IS NOT NULL)),
  CHECK (account_number IS NULL OR account_number ~ '^[A-Z0-9]{5,34}$'),
  CHECK (shows_from >= set_at),
  CHECK ((cancelled_at IS NULL) = (cancelled_by_user_id IS NULL))
);
CREATE INDEX online_payment_accounts_shop_idx ON online_payment_accounts (tenant_id, business_id, shows_from DESC);

-- Rows never change, except that a change still waiting can be cancelled, once.
CREATE OR REPLACE FUNCTION bukzora_payment_account_kept() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Payment accounts cannot be deleted.' USING ERRCODE = '55000'; END IF; IF (NEW.id, NEW.tenant_id, NEW.business_id, NEW.removal, NEW.bank_name, NEW.account_name, NEW.account_number, NEW.shows_from, NEW.set_by_user_id, NEW.set_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.business_id, OLD.removal, OLD.bank_name, OLD.account_name, OLD.account_number, OLD.shows_from, OLD.set_by_user_id, OLD.set_at) THEN RAISE EXCEPTION 'A payment account cannot be changed: set a new one.' USING ERRCODE = '55000'; END IF; IF OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL OR OLD.shows_from <= now() THEN RAISE EXCEPTION 'Only a change still waiting can be cancelled.' USING ERRCODE = '55000'; END IF; RETURN NEW; END $$;
CREATE TRIGGER online_payment_accounts_kept BEFORE UPDATE OR DELETE ON online_payment_accounts FOR EACH ROW EXECUTE FUNCTION bukzora_payment_account_kept();
