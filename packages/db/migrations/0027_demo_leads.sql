-- Where an enquiry came from: the website's "Ask for a call" form, or the short form a visitor fills before opening the
-- live demo (so Cynatech knows who looked at the demo and can call them).
ALTER TABLE enquiry ADD COLUMN source text NOT NULL DEFAULT 'site' CHECK (source IN ('site', 'demo'));

CREATE OR REPLACE FUNCTION pc_enquiries(u platform_user, a jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'name', e.name, 'phone', e.phone, 'email', e.email, 'hotel', e.hotel, 'city', e.city,
    'rooms', e.rooms, 'wants', e.wants, 'edition', e.edition, 'message', e.message, 'lang', e.lang, 'status', e.status, 'note', e.note,
    'handledBy', e.handled_by, 'handledAt', e.handled_at, 'propertyId', e.property_id, 'source', e.source) ORDER BY e.at DESC, e.id DESC), '[]')
  FROM (SELECT * FROM enquiry WHERE coalesce(a->>'status', 'all') = 'all' OR status = a->>'status' ORDER BY at DESC LIMIT 500) e
$$;
