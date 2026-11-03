-- 0002 Staff invites: the owner adds a person; they get a one-time link (WhatsApp) to set their own password.
ALTER TABLE app_user ADD COLUMN invite_token_hash bytea UNIQUE;
ALTER TABLE app_user ADD COLUMN invite_expires_at timestamptz;
ALTER TABLE app_user ADD COLUMN pin_failed int NOT NULL DEFAULT 0;
ALTER TABLE app_user ADD COLUMN pin_locked_until timestamptz;
ALTER TABLE app_user ADD COLUMN last_active_at timestamptz;
ALTER TABLE app_user ADD CONSTRAINT invite_only_when_invited CHECK (invite_token_hash IS NULL OR status = 'invited');
