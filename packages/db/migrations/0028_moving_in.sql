-- Moving to Pahuna from another program (D-100): its reservations and its old bills come across from Excel.

-- An advance the guest paid in the old program, before Pahuna: it is on the guest's bill (the balance is right at
-- checkout) but it is not money received today, so collections, the night audit and the cash drawer leave it out.
ALTER TABLE folio_line DROP CONSTRAINT folio_line_pay_mode_check;
ALTER TABLE folio_line ADD CONSTRAINT folio_line_pay_mode_check CHECK (pay_mode IN ('cash', 'upi', 'card', 'company', 'earlier'));
ALTER TABLE folio_line DROP CONSTRAINT folio_line_source_check;
ALTER TABLE folio_line ADD CONSTRAINT folio_line_source_check CHECK (source IN ('check_in', 'desk', 'checkout', 'night_audit', 'pos', 'import'));
ALTER TABLE folio_line ADD CONSTRAINT folio_line_earlier CHECK (pay_mode IS DISTINCT FROM 'earlier' OR kind = 'reversal' OR (kind = 'payment' AND source = 'import'));

-- The old program's booking number, so the same file can be imported twice without doubling a booking.
ALTER TABLE booking ADD COLUMN import_ref text CHECK (import_ref IS NULL OR length(import_ref) BETWEEN 1 AND 40);
CREATE UNIQUE INDEX booking_import_ref ON booking (property_id, lower(import_ref)) WHERE import_ref IS NOT NULL;

-- The old program's bill register: a record to look up and export. Not Pahuna's invoices: own numbers, outside
-- Pahuna's GST reports (they were filed from the old program), and never changed.
CREATE TABLE old_bill (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  bill_no       text NOT NULL CHECK (length(bill_no) BETWEEN 1 AND 40),
  bill_date     date NOT NULL,
  area          text NOT NULL DEFAULT '' CHECK (length(area) <= 40),
  customer      text NOT NULL DEFAULT '' CHECK (length(customer) <= 100),
  phone         text CHECK (phone IS NULL OR phone ~ '^[6-9][0-9]{9}$'),
  gstin         text NOT NULL DEFAULT '' CHECK (gstin = '' OR gstin ~ '^[0-9A-Z]{15}$'),
  taxable_paise bigint CHECK (taxable_paise BETWEEN -1000000000 AND 1000000000),
  tax_paise     bigint CHECK (tax_paise BETWEEN -1000000000 AND 1000000000),
  total_paise   bigint NOT NULL CHECK (total_paise BETWEEN -1000000000 AND 1000000000),
  paid_by       text NOT NULL DEFAULT '' CHECK (length(paid_by) <= 30),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  file_name     text NOT NULL DEFAULT '' CHECK (length(file_name) <= 120),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE UNIQUE INDEX old_bill_number ON old_bill (property_id, lower(bill_no), bill_date);
CREATE INDEX old_bill_day ON old_bill (property_id, bill_date);
CREATE TRIGGER old_bill_append_only BEFORE UPDATE OR DELETE ON old_bill FOR EACH ROW EXECUTE FUNCTION append_only();
ALTER TABLE old_bill ENABLE ROW LEVEL SECURITY;
ALTER TABLE old_bill FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON old_bill USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id());
CREATE TRIGGER old_bill_sync AFTER INSERT OR UPDATE ON old_bill FOR EACH ROW EXECUTE FUNCTION track_change();
GRANT SELECT, INSERT ON old_bill TO pahuna_app;
