-- 0015 Night audit, the owner's numbers, the day-end summary, Tally (S7, 2026-11-08).
--
-- The night audit closes each business day (it turns at 4 am by default, D-49): room nights are posted, guests who
-- never came are marked, and the day's numbers are kept in day_kpi. On an offline PC that was switched off, the missed
-- days are closed in order when it starts (D-61). The day-end summary to the owner is queued as a notification and
-- sent when there is internet (WhatsApp or email).

ALTER TABLE property_setting
  ADD COLUMN audit_hour      int NOT NULL DEFAULT 4 CHECK (audit_hour BETWEEN 0 AND 8),
  ADD COLUMN audited_through date,
  ADD COLUMN summary_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN summary_phones  text[] NOT NULL DEFAULT '{}' CHECK (array_length(summary_phones, 1) IS NULL OR array_length(summary_phones, 1) <= 5),
  ADD COLUMN summary_emails  text[] NOT NULL DEFAULT '{}' CHECK (array_length(summary_emails, 1) IS NULL OR array_length(summary_emails, 1) <= 5),
  ADD COLUMN summary_lang    text NOT NULL DEFAULT 'en' CHECK (summary_lang IN ('en', 'hi')),
  ADD COLUMN tally_company   text NOT NULL DEFAULT '' CHECK (length(tally_company) <= 100),
  ADD COLUMN tally_ledgers   jsonb NOT NULL DEFAULT '{}';

-- One row per closed business day. Never changed afterwards (a later correction shows on the day it is made).
CREATE TABLE day_kpi (
  property_id     uuid NOT NULL REFERENCES property(id),
  business_date   date NOT NULL,
  rooms_total     int NOT NULL,
  rooms_ooo       int NOT NULL,
  rooms_sold      int NOT NULL,
  room_revenue    bigint NOT NULL,                 -- before tax, after discounts
  fnb_revenue     bigint NOT NULL,
  other_revenue   bigint NOT NULL,
  collections     jsonb NOT NULL DEFAULT '{}',     -- money received by mode, net of refunds
  arrivals        int NOT NULL,
  departures      int NOT NULL,
  no_shows        int NOT NULL,
  closed_at       timestamptz NOT NULL DEFAULT now(),
  closed_by       text NOT NULL DEFAULT 'night audit',
  PRIMARY KEY (property_id, business_date)
);
CREATE TRIGGER day_kpi_append_only BEFORE UPDATE OR DELETE ON day_kpi FOR EACH ROW EXECUTE FUNCTION append_only();

CREATE TABLE notification (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES property(id),
  channel     text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  recipient   text NOT NULL CHECK (length(recipient) <= 120),
  kind        text NOT NULL CHECK (kind IN ('day_summary')),
  subject     text NOT NULL DEFAULT '' CHECK (length(subject) <= 200),
  body        text NOT NULL CHECK (length(body) <= 4000),
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'not_set_up')),
  attempts    int NOT NULL DEFAULT 0,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz
);
CREATE INDEX notification_queue ON notification (property_id, created_at) WHERE status = 'queued';

ALTER TABLE day_kpi ENABLE ROW LEVEL SECURITY; ALTER TABLE day_kpi FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON day_kpi USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id());
ALTER TABLE notification ENABLE ROW LEVEL SECURITY; ALTER TABLE notification FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON notification USING (property_id = current_property_id()) WITH CHECK (property_id = current_property_id());
-- The day's numbers reach the owner's phone for offline hotels too (sync, S4). day_kpi has no id: keyed by its date.
CREATE OR REPLACE FUNCTION track_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('pahuna.track_changes', true), 'off') = 'on' THEN
    INSERT INTO sync_change (property_id, tbl, pk)
      VALUES (NEW.property_id, TG_TABLE_NAME, coalesce(to_jsonb(NEW)->>'id', to_jsonb(NEW)->>'business_date', NEW.property_id::text));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER day_kpi_sync AFTER INSERT OR UPDATE ON day_kpi FOR EACH ROW EXECUTE FUNCTION track_change();

GRANT SELECT, INSERT ON day_kpi TO pahuna_app;
GRANT SELECT, INSERT, UPDATE (status, attempts, error, sent_at) ON notification TO pahuna_app;
GRANT UPDATE (audit_hour, audited_through, summary_enabled, summary_phones, summary_emails, summary_lang, tally_company, tally_ledgers) ON property_setting TO pahuna_app;
GRANT UPDATE (status) ON booking TO pahuna_app;
