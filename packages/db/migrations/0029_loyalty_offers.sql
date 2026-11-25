-- Loyalty points and offers on WhatsApp (D-121). A member is a mobile number: hotel guests and restaurant customers
-- alike. Points are the sum of their moves; nothing is overwritten.
--   earn     on a paid restaurant bill or a room invoice (one earn per bill)
--   redeem   paying part of a bill with points (pay mode 'points': on the bill, not money received)
--   reverse  a credit note takes back what that bill earned, in proportion
--   adjust   the owner adds or takes off points by hand, with a reason

ALTER TABLE property_setting ADD COLUMN loyalty_on boolean NOT NULL DEFAULT false;
ALTER TABLE property_setting ADD COLUMN loyalty_per_100 int NOT NULL DEFAULT 1 CHECK (loyalty_per_100 BETWEEN 1 AND 20);
ALTER TABLE property_setting ADD COLUMN loyalty_point_paise int NOT NULL DEFAULT 100 CHECK (loyalty_point_paise BETWEEN 10 AND 1000);
ALTER TABLE property_setting ADD COLUMN loyalty_min_redeem int NOT NULL DEFAULT 50 CHECK (loyalty_min_redeem BETWEEN 0 AND 100000);
GRANT UPDATE (loyalty_on, loyalty_per_100, loyalty_point_paise, loyalty_min_redeem) ON property_setting TO pahuna_app;

ALTER TABLE folio_line DROP CONSTRAINT folio_line_pay_mode_check;
ALTER TABLE folio_line ADD CONSTRAINT folio_line_pay_mode_check CHECK (pay_mode IN ('cash', 'upi', 'card', 'company', 'earlier', 'points'));
ALTER TABLE pos_payment DROP CONSTRAINT pos_payment_mode_check;
ALTER TABLE pos_payment ADD CONSTRAINT pos_payment_mode_check CHECK (mode IN ('cash', 'upi', 'card', 'company', 'due', 'points'));

CREATE TABLE loyalty_move (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES property(id),
  phone         text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  kind          text NOT NULL CHECK (kind IN ('earn', 'redeem', 'reverse', 'adjust')),
  points        int NOT NULL CHECK (points <> 0 AND points BETWEEN -10000000 AND 10000000),
  document_id   uuid,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 120),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (property_id, id),
  CHECK (CASE kind WHEN 'earn' THEN points > 0 WHEN 'redeem' THEN points < 0 WHEN 'reverse' THEN points < 0 ELSE true END),
  CHECK (kind = 'adjust' OR document_id IS NOT NULL OR kind = 'redeem'),
  FOREIGN KEY (property_id, document_id) REFERENCES document (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX loyalty_move_phone ON loyalty_move (property_id, phone, created_at);
CREATE UNIQUE INDEX loyalty_one_earn ON loyalty_move (document_id) WHERE kind = 'earn';
CREATE UNIQUE INDEX loyalty_one_reverse ON loyalty_move (document_id) WHERE kind = 'reverse';
CREATE TRIGGER loyalty_move_append_only BEFORE UPDATE OR DELETE ON loyalty_move FOR EACH ROW EXECUTE FUNCTION append_only();

-- Yes or no to offers, by mobile: a restaurant customer at the counter, or "stop" from anyone. The latest answer wins,
-- across this and a hotel guest's marketing consent.
CREATE TABLE offer_consent (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  phone        text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  name         text NOT NULL DEFAULT '' CHECK (length(name) <= 80),
  granted      boolean NOT NULL,
  source       text NOT NULL CHECK (source IN ('pos', 'desk', 'guest_request', 'stop')),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE INDEX offer_consent_phone ON offer_consent (property_id, phone, created_at);
CREATE TRIGGER offer_consent_append_only BEFORE UPDATE OR DELETE ON offer_consent FOR EACH ROW EXECUTE FUNCTION append_only();

-- An offer sent from the hotel's own WhatsApp: the message, who it was for (only people who said yes), and who has
-- been sent it so far.
CREATE TABLE campaign (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  title        text NOT NULL CHECK (length(title) BETWEEN 2 AND 60),
  message      text NOT NULL CHECK (length(message) BETWEEN 10 AND 700),
  audience     jsonb NOT NULL,
  recipients   int NOT NULL CHECK (recipients BETWEEN 1 AND 1000),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, id),
  FOREIGN KEY (property_id, created_by) REFERENCES app_user (property_id, id)
);
CREATE TABLE campaign_send (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  uuid NOT NULL REFERENCES property(id),
  campaign_id  uuid NOT NULL,
  phone        text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  name         text NOT NULL DEFAULT '' CHECK (length(name) <= 80),
  points       int NOT NULL DEFAULT 0,
  sent_at      timestamptz,
  sent_by      uuid,
  UNIQUE (property_id, id),
  UNIQUE (campaign_id, phone),
  FOREIGN KEY (property_id, campaign_id) REFERENCES campaign (property_id, id),
  FOREIGN KEY (property_id, sent_by) REFERENCES app_user (property_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['loyalty_move', 'offer_consent', 'campaign', 'campaign_send'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id())', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION track_change()', t || '_sync', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON loyalty_move, offer_consent, campaign, campaign_send TO pahuna_app;
GRANT UPDATE (sent_at, sent_by) ON campaign_send TO pahuna_app;
