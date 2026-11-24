-- Stock: what the kitchen has, what each dish uses, what is running low. Quantities are thousandths of the item's
-- unit (1.5 kg = 1500), whole numbers like paise. The shelf is the sum of the item's moves; nothing is overwritten.
--   purchase  adds (with what it cost, before GST)
--   waste     takes off, with why
--   count     the shelf really has N: the difference is recorded
--   use       taken off by the database when a dish's KOT goes to the kitchen, from the dish's recipe

CREATE TABLE stock_item (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  name_en      text NOT NULL CHECK (length(name_en) BETWEEN 2 AND 60),
  name_hi      text NOT NULL DEFAULT '' CHECK (length(name_hi) <= 60),
  unit         text NOT NULL CHECK (unit IN ('kg', 'g', 'l', 'ml', 'pcs', 'pkt', 'dozen')),
  low_at_milli bigint NOT NULL DEFAULT 0 CHECK (low_at_milli BETWEEN 0 AND 1000000000),
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id)
);
CREATE UNIQUE INDEX stock_item_name ON stock_item (property_id, lower(name_en)) WHERE active;

-- One portion of a dish uses this much of an item. "Removed" is active = false (kept for the history and for sync).
CREATE TABLE recipe_line (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  menu_item_id  uuid NOT NULL,
  stock_item_id uuid NOT NULL,
  qty_milli     bigint NOT NULL CHECK (qty_milli BETWEEN 1 AND 100000000),
  active        boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  UNIQUE (menu_item_id, stock_item_id),
  FOREIGN KEY (property_id, menu_item_id) REFERENCES menu_item (property_id, id),
  FOREIGN KEY (property_id, stock_item_id) REFERENCES stock_item (property_id, id)
);

CREATE TABLE stock_move (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  stock_item_id uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('purchase', 'waste', 'count', 'use')),
  qty_milli     bigint NOT NULL CHECK (qty_milli BETWEEN -1000000000 AND 1000000000),
  cost_paise    bigint CHECK (cost_paise BETWEEN 0 AND 100000000),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 120),
  pos_line_id   uuid,
  business_date date NOT NULL,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (property_id, id),
  CHECK (CASE kind WHEN 'purchase' THEN qty_milli > 0 WHEN 'waste' THEN qty_milli < 0 WHEN 'use' THEN qty_milli < 0 AND pos_line_id IS NOT NULL ELSE true END),
  CHECK ((kind = 'purchase') = (cost_paise IS NOT NULL)),
  CHECK (kind = 'use' OR created_by IS NOT NULL),
  FOREIGN KEY (property_id, stock_item_id) REFERENCES stock_item (property_id, id),
  FOREIGN KEY (property_id, pos_line_id) REFERENCES pos_line (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX stock_move_item ON stock_move (property_id, stock_item_id, created_at);
CREATE INDEX stock_move_day ON stock_move (property_id, business_date);
CREATE TRIGGER stock_move_append_only BEFORE UPDATE OR DELETE ON stock_move FOR EACH ROW EXECUTE FUNCTION append_only();

-- When a dish goes to the kitchen (its line gets a KOT), its recipe comes off the shelf, once.
CREATE FUNCTION stock_use_on_kot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO stock_move (property_id, stock_item_id, kind, qty_milli, pos_line_id, business_date)
  SELECT NEW.property_id, r.stock_item_id, 'use', -(r.qty_milli * NEW.qty), NEW.id, k.business_date
  FROM recipe_line r JOIN stock_item s ON s.id = r.stock_item_id AND s.active
    JOIN kot k ON k.id = NEW.kot_id
  WHERE r.menu_item_id = NEW.item_id AND r.active AND r.property_id = NEW.property_id;
  RETURN NULL;
END $$;
CREATE TRIGGER pos_line_stock_use AFTER UPDATE OF kot_id ON pos_line FOR EACH ROW
  WHEN (OLD.kot_id IS NULL AND NEW.kot_id IS NOT NULL) EXECUTE FUNCTION stock_use_on_kot();

-- ---------------------------------------------------------------- tenancy, grants, sync
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stock_item', 'recipe_line', 'stock_move'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION track_change()', t || '_sync', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE (name_en, name_hi, unit, low_at_milli, active) ON stock_item TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (qty_milli, active, updated_at) ON recipe_line TO pahuna_app;
GRANT SELECT, INSERT ON stock_move TO pahuna_app;
