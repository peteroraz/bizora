-- An owner, manager or accountant says a shop's expenses for a day or a month are complete, including "none"
-- (ADR-075). Estimated profit is shown only for periods whose expenses are confirmed for every shop that traded.
-- Rows are never deleted: recording an expense later in a confirmed period marks the confirmation undone.
CREATE TABLE IF NOT EXISTS expense_confirmations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  business_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  period varchar(5) NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  had_expenses boolean NOT NULL,
  confirmed_by uuid NOT NULL REFERENCES users (id),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  undone_by_expense_id uuid,
  CONSTRAINT expense_confirmations_period_ck CHECK (period IN ('day', 'month')),
  CONSTRAINT expense_confirmations_range_ck CHECK (period_end >= period_start),
  CONSTRAINT expense_confirmations_business_fk FOREIGN KEY (tenant_id, business_id) REFERENCES businesses (tenant_id, id),
  CONSTRAINT expense_confirmations_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
-- One standing confirmation per shop and period.
CREATE UNIQUE INDEX IF NOT EXISTS expense_confirmations_active_uq
  ON expense_confirmations (tenant_id, branch_id, period, period_start) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS expense_confirmations_lookup_idx
  ON expense_confirmations (tenant_id, business_id, period_start, period_end);
