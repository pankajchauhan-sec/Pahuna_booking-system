-- 0010 Live updates (S2): every outbox event is announced the moment its transaction commits (NOTIFY is
-- transactional: a rolled-back change announces nothing). The API listens once and tells only the screens of that
-- property. The message carries no data, only "what kind of thing changed"; screens re-read what they show.
CREATE OR REPLACE FUNCTION outbox_announce() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('pahuna_live', json_build_object('p', NEW.property_id, 't', NEW.topic)::text);
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_announce AFTER INSERT ON outbox_event FOR EACH ROW EXECUTE FUNCTION outbox_announce();
