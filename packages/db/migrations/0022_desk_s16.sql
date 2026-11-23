-- 0022 Front desk money (S16, 2026-11-19): room moves after check-in, split bills at checkout, group master folios.
--
-- * Room move: the stay keeps its folio and moves to the new room from today's business date. Nights already posted keep
--   the old room's text and price. Each move is a row in room_move (append-only): from and to room and type, the rate
--   before and after, who moved and who approved. The registers and the leak report read it.
-- * Split bill: one folio can end in 2 to 4 invoices (bill_part 1..n), each from the normal series. Which folio lines went
--   to which invoice is kept in folio_line_bill. A folio still has at most one invoice when it isn't split.
-- * Group master folio: a booking of several rooms can be a group with a name and a payer (a company or a person). It
--   gets one extra folio (kind 'master', no stay). Each room says what goes to the master: nothing, its room nights, or
--   all its charges. A master line keeps the stay it came from (stay_id), so "a night is charged once" still holds.
--
-- Sync and backups copy whole rows (to_jsonb / json_agg), so new columns travel by themselves; the two new tables get
-- the sync trigger here and are listed in packages/domain/src/sync.ts (REPLICATED).

-- ---------------------------------------------------------------- room moves
CREATE TABLE room_move (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES property(id),
  stay_id        uuid NOT NULL,
  business_date  date NOT NULL,
  from_room_id   uuid NOT NULL,
  to_room_id     uuid NOT NULL,
  from_type_id   uuid NOT NULL,
  to_type_id     uuid NOT NULL,
  -- same_type: no approval. keep_rate: another type at the old price (an upgrade). new_rate: the new type's price from tonight.
  rate_choice    text NOT NULL CHECK (rate_choice IN ('same_type', 'keep_rate', 'new_rate')),
  old_rate_paise bigint NOT NULL CHECK (old_rate_paise > 0),
  new_rate_paise bigint NOT NULL CHECK (new_rate_paise > 0),
  reason         text NOT NULL DEFAULT '' CHECK (length(reason) <= 200),
  approved_by    uuid,
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, stay_id) REFERENCES stay (property_id, id),
  FOREIGN KEY (property_id, from_room_id) REFERENCES room (property_id, id),
  FOREIGN KEY (property_id, to_room_id) REFERENCES room (property_id, id),
  FOREIGN KEY (property_id, from_type_id) REFERENCES room_type (property_id, id),
  FOREIGN KEY (property_id, to_type_id) REFERENCES room_type (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id),
  FOREIGN KEY (property_id, approved_by) REFERENCES app_user (property_id, id),
  CHECK (from_room_id <> to_room_id),
  CHECK ((rate_choice = 'same_type') = (from_type_id = to_type_id)),
  CHECK (rate_choice = 'same_type' OR approved_by IS NOT NULL),
  CHECK (rate_choice = 'new_rate' OR old_rate_paise = new_rate_paise)
);
CREATE INDEX room_move_stay ON room_move (stay_id, created_at);
CREATE INDEX room_move_at ON room_move (property_id, created_at DESC);
CREATE TRIGGER room_move_append_only BEFORE UPDATE OR DELETE ON room_move FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------- split bills
ALTER TABLE document ADD COLUMN bill_part smallint CHECK (bill_part IS NULL OR bill_part BETWEEN 1 AND 4);
ALTER TABLE document ADD CONSTRAINT document_bill_part_folio CHECK (bill_part IS NULL OR folio_id IS NOT NULL);
DROP INDEX document_one_per_folio;
-- One invoice per folio, or one per part of a split bill (never both: the app issues either the one bill or the parts).
CREATE UNIQUE INDEX document_one_per_folio ON document (folio_id, coalesce(bill_part, 0)) WHERE folio_id IS NOT NULL;

CREATE TABLE folio_line_bill (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(), -- sync keys rows by id
  property_id   uuid NOT NULL REFERENCES property(id),
  folio_line_id uuid NOT NULL UNIQUE REFERENCES folio_line(id), -- a line is on one invoice
  document_id   uuid NOT NULL,
  FOREIGN KEY (property_id, document_id) REFERENCES document (property_id, id)
);
CREATE INDEX folio_line_bill_document ON folio_line_bill (document_id);
CREATE TRIGGER folio_line_bill_append_only BEFORE UPDATE OR DELETE ON folio_line_bill FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------- group master folio
ALTER TABLE booking
  ADD COLUMN group_name       text CHECK (group_name IS NULL OR length(group_name) BETWEEN 2 AND 80),
  ADD COLUMN payer_company_id uuid,
  ADD COLUMN payer_name       text CHECK (payer_name IS NULL OR length(payer_name) BETWEEN 2 AND 100),
  ADD COLUMN payer_gstin      text CHECK (payer_gstin IS NULL OR payer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  ADD COLUMN payer_address    text NOT NULL DEFAULT '' CHECK (length(payer_address) <= 200);
ALTER TABLE booking ADD FOREIGN KEY (property_id, payer_company_id) REFERENCES company (property_id, id);
ALTER TABLE booking ADD CONSTRAINT booking_group_payer CHECK (group_name IS NULL OR payer_name IS NOT NULL);

ALTER TABLE folio ADD COLUMN kind text NOT NULL DEFAULT 'room' CHECK (kind IN ('room', 'master'));
ALTER TABLE folio ALTER COLUMN stay_id DROP NOT NULL;
ALTER TABLE folio ADD CONSTRAINT folio_master_no_stay CHECK ((kind = 'master') = (stay_id IS NULL));
CREATE UNIQUE INDEX folio_one_master ON folio (booking_id) WHERE kind = 'master';

-- What a room sends to its group's master folio, from the next posting on.
ALTER TABLE stay ADD COLUMN route text NOT NULL DEFAULT 'none' CHECK (route IN ('none', 'room', 'all'));

-- ---------------------------------------------------------------- tenancy, grants, sync
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['room_move', 'folio_line_bill'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION track_change()', t || '_sync', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON room_move, folio_line_bill TO pahuna_app;
GRANT UPDATE (room_type_id, rate_paise, route) ON stay TO pahuna_app;
GRANT UPDATE (group_name, payer_company_id, payer_name, payer_gstin, payer_address) ON booking TO pahuna_app;
