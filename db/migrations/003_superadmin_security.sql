-- 003: §4, §11–§14 (xavfsizlik), §32 (audit), §34 (seanslar), §35 (backup), §3.1 favqulodda.
-- Asosiy talab: Telegram akkaunti yagona kalit emas. Super Admin uchun MFA majburiy.
BEGIN;

-- Super Admin mustaqil autentifikatsiyasi
ALTER TABLE users
  ADD COLUMN mfa_enabled         boolean NOT NULL DEFAULT false,
  ADD COLUMN mfa_enrolled_at     timestamptz,
  ADD COLUMN password_changed_at timestamptz,
  ADD COLUMN failed_login_count  integer NOT NULL DEFAULT 0,
  ADD COLUMN locked_until        timestamptz;

-- NOT VALID: yangi va o'zgargan qatorlar tekshiriladi, mavjud qatorlar bloklanmaydi
ALTER TABLE users ADD CONSTRAINT super_admin_requires_mfa
  CHECK (NOT is_super_admin OR mfa_enabled) NOT VALID;

ALTER TABLE sessions
  ADD COLUMN auth_method     text CHECK (auth_method IN ('telegram','password','mfa_totp')),
  ADD COLUMN mfa_verified_at timestamptz,
  ADD COLUMN is_admin_session boolean NOT NULL DEFAULT false,
  ADD COLUMN last_seen_at    timestamptz;

CREATE TABLE login_attempts (
  id              bigserial PRIMARY KEY,
  user_id         bigint REFERENCES users(id),
  identifier_hash text NOT NULL,              -- telefon/ID xesh, ochiq emas
  ip              inet,
  channel         text NOT NULL CHECK (channel IN ('telegram','password','mfa_totp')),
  success         boolean NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_recent ON login_attempts (identifier_hash, created_at);

-- Yangi qurilma: Super Admin tasdiqlamaguncha ruxsat yo'q
CREATE TABLE trusted_devices (
  id            bigserial PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES users(id),
  device_hash   text NOT NULL,
  label         text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  approved_by   bigint REFERENCES users(id),
  approved_at   timestamptz,
  revoked_at    timestamptz,
  UNIQUE (user_id, device_hash)
);

-- Ogohlantirishlar: Telegram'dan tashqari kanal ham (§11)
CREATE TABLE alert_channels (
  id          bigserial PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id),
  channel     text NOT NULL CHECK (channel IN ('telegram','email')),
  address_enc bytea NOT NULL,                 -- shifrlangan
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE security_alerts (
  id                 bigserial PRIMARY KEY,
  kind               text NOT NULL,
  severity           text NOT NULL CHECK (severity IN ('info','warning','critical')),
  user_id            bigint REFERENCES users(id),
  payload            jsonb NOT NULL DEFAULT '{}'::jsonb,
  delivered_channels text[] NOT NULL DEFAULT '{}',
  created_at         timestamptz NOT NULL DEFAULT now(),
  acknowledged_by    bigint REFERENCES users(id),
  acknowledged_at    timestamptz
);

-- Favqulodda bloklash tarixi (system_settings joriy holat, bu esa tarix)
CREATE TABLE emergency_events (
  id         bigserial PRIMARY KEY,
  action     text NOT NULL CHECK (action IN ('enable','disable')),
  reason     text NOT NULL,
  actor_id   bigint REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Backup va tiklash
ALTER TABLE backups
  ADD COLUMN retention_until timestamptz,
  ADD COLUMN trigger_reason  text;

CREATE TABLE backup_restores (
  id           bigserial PRIMARY KEY,
  backup_id    bigint NOT NULL REFERENCES backups(id),
  requested_by bigint NOT NULL REFERENCES users(id),
  status       text NOT NULL DEFAULT 'requested'
                 CHECK (status IN ('requested','running','verified','failed')),
  started_at   timestamptz,
  finished_at  timestamptz,
  notes        text
);

-- Super Admin rolini faqat mavjud Super Admin o'zgartiradi.
-- Har o'zgarish ogohlantirish yaratadi. Actor app tranzaksiyada SET LOCAL app.actor_id bilan beriladi.
CREATE OR REPLACE FUNCTION current_actor_id() RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.actor_id', true), '')::bigint
$$;

CREATE OR REPLACE FUNCTION actor_is_super_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT is_super_admin FROM users WHERE id = current_actor_id()), false)
$$;

CREATE OR REPLACE FUNCTION guard_super_admin_role() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE sa_role smallint;
BEGIN
  SELECT id INTO sa_role FROM roles WHERE code = 'super_admin';
  IF COALESCE(NEW.role_id, OLD.role_id) = sa_role THEN
    IF NOT actor_is_super_admin() THEN
      RAISE EXCEPTION 'super_admin rolini faqat Super Admin o''zgartira oladi';
    END IF;
    INSERT INTO security_alerts (kind, severity, user_id, payload)
    VALUES ('super_admin_role_changed', 'critical', COALESCE(NEW.user_id, OLD.user_id),
            jsonb_build_object('op', TG_OP, 'actor', current_actor_id()));
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER user_roles_super_admin_guard
  BEFORE INSERT OR DELETE ON user_roles
  FOR EACH ROW EXECUTE FUNCTION guard_super_admin_role();

CREATE OR REPLACE FUNCTION guard_super_admin_flag() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_super_admin IS DISTINCT FROM OLD.is_super_admin THEN
    IF NOT actor_is_super_admin() THEN
      RAISE EXCEPTION 'Super Admin belgisini faqat Super Admin o''zgartira oladi';
    END IF;
    INSERT INTO security_alerts (kind, severity, user_id, payload)
    VALUES ('super_admin_flag_changed', 'critical', NEW.id,
            jsonb_build_object('new', NEW.is_super_admin, 'actor', current_actor_id()));
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER users_super_admin_flag_guard
  BEFORE UPDATE OF is_super_admin ON users
  FOR EACH ROW EXECUTE FUNCTION guard_super_admin_flag();

-- Favqulodda bloklash o'zgarsa — darhol ogohlantirish
CREATE OR REPLACE FUNCTION alert_emergency_lock() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.key = 'emergency_lock' THEN
    INSERT INTO security_alerts (kind, severity, user_id, payload)
    VALUES ('emergency_lock_changed', 'critical', NEW.updated_by, NEW.value);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER system_settings_emergency_alert
  AFTER INSERT OR UPDATE ON system_settings
  FOR EACH ROW EXECUTE FUNCTION alert_emergency_lock();

-- Tiklash boshlanishi — ogohlantirish
CREATE OR REPLACE FUNCTION alert_restore_started() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO security_alerts (kind, severity, user_id, payload)
  VALUES ('restore_requested', 'critical', NEW.requested_by,
          jsonb_build_object('backup_id', NEW.backup_id));
  RETURN NEW;
END $$;

CREATE TRIGGER backup_restores_alert
  AFTER INSERT ON backup_restores
  FOR EACH ROW EXECUTE FUNCTION alert_restore_started();

-- Audit tamper-evident zanjir: har qator oldingi qator hashini o'z ichiga oladi.
-- 001 dagi append-only trigger (audit_logs_no_update) saqlanadi.
CREATE OR REPLACE FUNCTION audit_row_hash(p_prev text, r audit_logs) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT encode(digest(concat_ws('|', p_prev, r.actor_id, r.session_id, r.action,
         r.object_type, r.object_id, r.old_value::text, r.new_value::text,
         r.success, r.created_at::text), 'sha256'), 'hex')
$$;

CREATE OR REPLACE FUNCTION audit_logs_chain() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(7731001);   -- zanjir parallel yozuvda buzilmasin
  SELECT row_hash INTO last_hash FROM audit_logs ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := COALESCE(last_hash, 'GENESIS');
  NEW.row_hash  := audit_row_hash(NEW.prev_hash, NEW);
  RETURN NEW;
END $$;

CREATE TRIGGER audit_logs_chain_trg
  BEFORE INSERT ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_chain();

-- Zanjirni tekshirish: buzilgan qatorlar soni (0 = toza)
CREATE OR REPLACE FUNCTION verify_audit_chain() RETURNS bigint
LANGUAGE plpgsql STABLE AS $$
DECLARE r audit_logs; expected text := 'GENESIS'; bad bigint := 0;
BEGIN
  FOR r IN SELECT * FROM audit_logs ORDER BY id LOOP
    IF r.prev_hash IS DISTINCT FROM expected
       OR r.row_hash IS DISTINCT FROM audit_row_hash(r.prev_hash, r) THEN
      bad := bad + 1;
    END IF;
    expected := r.row_hash;
  END LOOP;
  RETURN bad;
END $$;

COMMIT;
