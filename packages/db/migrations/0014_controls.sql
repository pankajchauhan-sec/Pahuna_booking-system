-- 0014 Controls and the advanced folio (S6, 2026-11-08).
--
-- * Approvals: actions that leak money (undo a charge, a big discount, moving a charge to another room, cancelling food
--   already cooked, a credit note, a cash shortage) need a manager. The manager approves on the same screen with their
--   PIN; who asked, who approved and why is kept, and can't be changed.
-- * Discounts: their own folio line (never a changed price), with a reason; the bill taxes the discounted value.
-- * Credit notes: an issued invoice is never edited; a credit note from its own series cancels it.
-- * Shifts: each cashier opens with a float and closes by counting the cash; the difference is recorded.
-- * Companies (city ledger): a stay billed to a company on credit, payments received later with TDS deducted.

-- ---------------------------------------------------------------- approvals
CREATE TABLE approval (
  id           bigserial PRIMARY KEY,
  property_id  uuid NOT NULL REFERENCES property(id),
  action       text NOT NULL,
  requested_by uuid NOT NULL,
  approved_by  uuid NOT NULL,
  reason       text NOT NULL DEFAULT '' CHECK (length(reason) <= 200),
  entity       text,
  entity_id    text,
  data         jsonb NOT NULL DEFAULT '{}',
  at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (property_id, requested_by) REFERENCES app_user (property_id, id),
  FOREIGN KEY (property_id, approved_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX approval_at ON approval (property_id, at DESC);
CREATE TRIGGER approval_append_only BEFORE UPDATE OR DELETE ON approval FOR EACH ROW EXECUTE FUNCTION append_only();

ALTER TABLE property_setting
  ADD COLUMN discount_pct_desk  int NOT NULL DEFAULT 10 CHECK (discount_pct_desk BETWEEN 0 AND 100),
  ADD COLUMN cash_tolerance     bigint NOT NULL DEFAULT 10000 CHECK (cash_tolerance BETWEEN 0 AND 10000000),
  ADD COLUMN kot_cancel_approval boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------- discounts on the folio; company (credit) payments
ALTER TABLE folio_line DROP CONSTRAINT folio_line_kind_check;
ALTER TABLE folio_line ADD CONSTRAINT folio_line_kind_check CHECK (kind IN ('charge', 'payment', 'refund', 'reversal', 'discount'));
ALTER TABLE folio_line ADD CONSTRAINT folio_line_discount CHECK (kind <> 'discount' OR (charge_code IS NOT NULL AND pay_mode IS NULL AND amount_paise < 0 AND unit_paise = amount_paise AND quantity = 1 AND reason IS NOT NULL));
ALTER TABLE folio_line DROP CONSTRAINT folio_line_pay_mode_check;
ALTER TABLE folio_line ADD CONSTRAINT folio_line_pay_mode_check CHECK (pay_mode IN ('cash', 'upi', 'card', 'company'));
ALTER TABLE folio_line ADD COLUMN transferred_from uuid;   -- a charge moved here from another guest's folio

-- ---------------------------------------------------------------- credit notes
ALTER TABLE doc_series DROP CONSTRAINT doc_series_doc_type_check;
ALTER TABLE doc_series ADD CONSTRAINT doc_series_doc_type_check CHECK (doc_type IN ('tax_invoice', 'bill_of_supply', 'credit_note'));
ALTER TABLE document DROP CONSTRAINT document_doc_type_check;
ALTER TABLE document ADD CONSTRAINT document_doc_type_check CHECK (doc_type IN ('tax_invoice', 'bill_of_supply', 'credit_note'));
ALTER TABLE document ADD COLUMN original_id uuid;
ALTER TABLE document ADD CONSTRAINT document_credit_note_original CHECK ((doc_type = 'credit_note') = (original_id IS NOT NULL));
ALTER TABLE document ADD FOREIGN KEY (property_id, original_id) REFERENCES document (property_id, id);
CREATE UNIQUE INDEX document_one_credit_note ON document (original_id) WHERE original_id IS NOT NULL;
ALTER TABLE document DROP CONSTRAINT document_has_source;
ALTER TABLE document ADD CONSTRAINT document_has_source CHECK (folio_id IS NOT NULL OR pos_order_id IS NOT NULL OR original_id IS NOT NULL);

-- ---------------------------------------------------------------- restaurant discounts
ALTER TABLE pos_order
  ADD COLUMN discount_paise  bigint NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  ADD COLUMN discount_reason text,
  ADD COLUMN discount_by     uuid;
ALTER TABLE pos_order ADD CONSTRAINT pos_order_discount_reason CHECK (discount_paise = 0 OR discount_reason IS NOT NULL);

-- ---------------------------------------------------------------- shifts
CREATE TABLE shift (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES property(id),
  user_id        uuid NOT NULL,
  opened_at      timestamptz NOT NULL DEFAULT now(),
  opening_paise  bigint NOT NULL CHECK (opening_paise >= 0),
  closed_at      timestamptz,
  expected_paise bigint,
  counted_paise  bigint,
  variance_paise bigint,
  counts         jsonb,                              -- notes and coins counted, e.g. {"500": 4, "100": 12}
  note           text CHECK (length(note) <= 200),
  approved_by    uuid,
  UNIQUE (property_id, id),
  CHECK ((closed_at IS NULL) = (counted_paise IS NULL)),
  FOREIGN KEY (property_id, user_id) REFERENCES app_user (property_id, id)
);
CREATE UNIQUE INDEX shift_one_open ON shift (user_id) WHERE closed_at IS NULL;

-- ---------------------------------------------------------------- companies (city ledger)
CREATE TABLE company (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id        uuid NOT NULL REFERENCES property(id),
  name               text NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  gstin              text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  address            text NOT NULL DEFAULT '' CHECK (length(address) <= 200),
  contact            text NOT NULL DEFAULT '' CHECK (length(contact) <= 80),
  credit_limit_paise bigint NOT NULL DEFAULT 0 CHECK (credit_limit_paise >= 0),
  tds_bp             int NOT NULL DEFAULT 200 CHECK (tds_bp BETWEEN 0 AND 3000),
  active             boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id)
);
-- Amounts: + the company owes more (an invoice); − it owes less (a payment, TDS it deducted, a credit note).
CREATE TABLE ledger_entry (
  id           bigserial PRIMARY KEY,
  property_id  uuid NOT NULL REFERENCES property(id),
  company_id   uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('invoice', 'payment', 'tds', 'credit_note')),
  document_id  uuid,
  amount_paise bigint NOT NULL CHECK (amount_paise <> 0),
  mode         text CHECK (mode IN ('cash', 'upi', 'card', 'bank')),
  reference    text NOT NULL DEFAULT '' CHECK (length(reference) <= 60),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (property_id, company_id) REFERENCES company (property_id, id),
  FOREIGN KEY (property_id, document_id) REFERENCES document (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id),
  CHECK ((kind IN ('invoice', 'credit_note')) = (document_id IS NOT NULL)),
  CHECK (kind <> 'invoice' OR amount_paise > 0),
  CHECK (kind = 'invoice' OR amount_paise < 0)
);
CREATE INDEX ledger_entry_company ON ledger_entry (company_id, created_at);
CREATE TRIGGER ledger_entry_append_only BEFORE UPDATE OR DELETE ON ledger_entry FOR EACH ROW EXECUTE FUNCTION append_only();
ALTER TABLE stay ADD COLUMN company_id uuid;
ALTER TABLE stay ADD FOREIGN KEY (property_id, company_id) REFERENCES company (property_id, id);

-- ---------------------------------------------------------------- tenancy, grants, sync
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval', 'shift', 'company', 'ledger_entry'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION track_change()', t || '_sync', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON approval, ledger_entry TO pahuna_app;
GRANT USAGE ON SEQUENCE approval_id_seq, ledger_entry_id_seq TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (closed_at, expected_paise, counted_paise, variance_paise, counts, note, approved_by) ON shift TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (name, gstin, address, contact, credit_limit_paise, tds_bp, active) ON company TO pahuna_app;
GRANT UPDATE (discount_paise, discount_reason, discount_by) ON pos_order TO pahuna_app;
GRANT UPDATE (company_id) ON stay TO pahuna_app;
GRANT UPDATE (discount_pct_desk, cash_tolerance, kot_cancel_approval) ON property_setting TO pahuna_app;
