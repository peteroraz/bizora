-- ADR-080: enquiries from Bizora Online storefronts.

-- Besides the owner and managers, the people the owner chose to receive enquiries (when inviting them, or later).
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS receives_enquiries boolean NOT NULL DEFAULT false;
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS receives_enquiries boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS online_enquiries (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  business_id uuid NOT NULL,
  -- The item asked about, if any: kept by name too, so the enquiry still reads right if the item is removed.
  listing_id uuid,
  item_name varchar(200),
  name varchar(120) NOT NULL,
  phone_e164 varchar(20) NOT NULL,
  location varchar(200),
  comment varchar(1000),
  status varchar(16) NOT NULL DEFAULT 'new',
  handled_by uuid,
  handled_at timestamptz,
  customer_id uuid,
  via varchar(16),
  consented_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT online_enquiries_business_fk FOREIGN KEY (tenant_id, business_id) REFERENCES businesses (tenant_id, id),
  CONSTRAINT online_enquiries_status_ck CHECK (status IN ('new', 'handled'))
);
CREATE INDEX IF NOT EXISTS online_enquiries_list_idx ON online_enquiries (tenant_id, business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS online_enquiries_phone_idx ON online_enquiries (tenant_id, business_id, phone_e164, created_at DESC);

-- Enquiries in the side menu (ADR-080). Each business keeps the menu items it shows (Settings › Setup).
UPDATE businesses SET visible_modules = array_append(visible_modules, 'enquiries')
  WHERE NOT ('enquiries' = ANY (visible_modules));
ALTER TABLE businesses
  ALTER COLUMN visible_modules SET DEFAULT ARRAY['home','sales','stock','customers','debtors','money','staff','online','enquiries','reports','settings'];
