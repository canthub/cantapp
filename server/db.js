import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

let db;

const MIGRATIONS = [
  `
  CREATE TABLE members (
    id INTEGER PRIMARY KEY,
    last_name TEXT NOT NULL DEFAULT '',
    first_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    phone TEXT NOT NULL DEFAULT '',
    voice_part TEXT NOT NULL DEFAULT '',
    is_admin INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE member_choirs (
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    choir TEXT NOT NULL,
    PRIMARY KEY (member_id, choir)
  );

  CREATE TABLE login_codes (
    id INTEGER PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL DEFAULT '',
    end_time TEXT NOT NULL DEFAULT '',
    starts_at TEXT NOT NULL,
    country TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    venue TEXT NOT NULL DEFAULT '',
    is_tour INTEGER NOT NULL DEFAULT 0,
    deadline_at TEXT NOT NULL,
    dress_rehearsal_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    published_at TEXT,
    closed_at TEXT,
    report_sent_at TEXT,
    source TEXT NOT NULL DEFAULT 'manual',
    external_uid TEXT UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE event_choirs (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    choir TEXT NOT NULL,
    PRIMARY KEY (event_id, choir)
  );

  CREATE TABLE responses (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    set_by_admin INTEGER NOT NULL DEFAULT 0,
    responded_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (event_id, member_id)
  );

  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    read_at TEXT
  );
  CREATE INDEX notifications_member ON notifications(member_id, created_at);

  CREATE TABLE reminder_log (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    sent_at TEXT NOT NULL
  );
  CREATE INDEX reminder_log_event_member ON reminder_log(event_id, member_id, kind);

  CREATE TABLE push_subscriptions (
    id INTEGER PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE email_log (
    id INTEGER PRIMARY KEY,
    to_address TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // A naptárból legutóbb importált értékek – újraimportáláskor csak a naptárban változott mezőket írjuk felül.
  `ALTER TABLE events ADD COLUMN external_data TEXT;`,
  // Melyik naptárból jött az esemény – a naptárból törölt események felismeréséhez.
  `ALTER TABLE events ADD COLUMN external_source TEXT;`,
  // Meghívottak: 'all' = a kórus(ok) minden tagja, 'selected' = csak az event_invites-ban szereplők.
  `ALTER TABLE events ADD COLUMN invite_mode TEXT NOT NULL DEFAULT 'all';
  CREATE TABLE event_invites (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, member_id)
  );`,
  // Lakóhely (irányítószám + település) és a hozzá tartozó koordináta – a helyszínhez közel lakók előresorolásához.
  `ALTER TABLE members ADD COLUMN postal_code TEXT NOT NULL DEFAULT '';
  ALTER TABLE members ADD COLUMN home_city TEXT NOT NULL DEFAULT '';
  ALTER TABLE members ADD COLUMN home_lat REAL;
  ALTER TABLE members ADD COLUMN home_lng REAL;
  ALTER TABLE members ADD COLUMN geo_key TEXT;
  CREATE TABLE geocode_cache (
    query TEXT PRIMARY KEY,
    lat REAL,
    lng REAL,
    created_at TEXT NOT NULL
  );`,
  // Személyes naptár-feliratkozás titkos kulcsa (a link: /api/calendar/<kulcs>.ics).
  `ALTER TABLE members ADD COLUMN calendar_token TEXT;
  CREATE UNIQUE INDEX members_calendar_token ON members(calendar_token);`,
  // Több napos események (utolsó nap) és szálláskérés: az eseménynél engedélyezhető, a tag a válaszában kérheti.
  `ALTER TABLE events ADD COLUMN end_date TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN accommodation INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE responses ADD COLUMN accommodation INTEGER NOT NULL DEFAULT 0;`,
  // Kisegítő művészek (külsősök): nem tartoznak kórushoz, csak az event_guests-ben felsorolt eseményekre hívjuk meg őket.
  `ALTER TABLE members ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE event_guests (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, member_id)
  );`,
  // A szálláskérés kötelező választás („igen, kérek” / „nem kérek”): accommodation_set = válaszolt-e már.
  `ALTER TABLE responses ADD COLUMN accommodation_set INTEGER NOT NULL DEFAULT 0;
  UPDATE responses SET accommodation_set = 1 WHERE accommodation = 1;`,
  // Link a tanult művek kottáihoz (pl. Google Drive mappa).
  `ALTER TABLE events ADD COLUMN scores_url TEXT NOT NULL DEFAULT '';`,
  // Nyilvános (a honlapra kerülő) esemény: jelölés, leírás a közönségnek, jegyvásárlási link és plakát/kép.
  `ALTER TABLE events ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE events ADD COLUMN public_description TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN ticket_url TEXT NOT NULL DEFAULT '';
  CREATE TABLE event_images (
    event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    file_name TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );`,
  // Honlap (WordPress, The Events Calendar) szinkron: a honlapon létrehozott esemény és kép azonosítója, állapota.
  // wp_rev: az esemény minden (honlapot érintő) módosításakor eggyel nő (trigger); ha eltér a legutóbb elküldöttől
  // (wp_synced_rev), az eseményt újra kell küldeni. wp_synced_at: a legutóbbi sikeres küldés ideje.
  `ALTER TABLE events ADD COLUMN wp_rev INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE events ADD COLUMN wp_synced_rev INTEGER;
  CREATE TRIGGER events_wp_rev AFTER UPDATE OF name, type, date, end_date, start_time, end_time, country, city, address, venue,
    status, is_public, public_description, ticket_url, updated_at ON events
  BEGIN
    UPDATE events SET wp_rev = wp_rev + 1 WHERE id = NEW.id;
  END;
  ALTER TABLE events ADD COLUMN wp_event_id INTEGER;
  ALTER TABLE events ADD COLUMN wp_url TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN wp_media_id INTEGER;
  ALTER TABLE events ADD COLUMN wp_image_key TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN wp_synced_at TEXT;
  ALTER TABLE events ADD COLUMN wp_sync_error TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN wp_warning TEXT NOT NULL DEFAULT '';
  CREATE TABLE wp_deletions (
    wp_event_id INTEGER PRIMARY KEY,
    wp_media_id INTEGER,
    created_at TEXT NOT NULL
  );`,
];

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate();
  return db;
}

function migrate() {
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  for (let i = version; i < MIGRATIONS.length; i++) {
    tx(() => {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
    });
  }
}

export function getDb() {
  if (!db) throw new Error('Az adatbázis nincs megnyitva');
  return db;
}

let depth = 0;
export function tx(fn) {
  // Egymásba ágyazott hívásnál a külső tranzakció a mérvadó.
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    depth--;
  }
}

export const nowIso = (now = new Date()) => new Date(now).toISOString();
