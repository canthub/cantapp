import { getDb, tx, nowIso } from './db.js';
import { CHOIRS, EVENT_TYPES, mapsUrl, accommodationAllowed } from '../shared/constants.js';
import {
  isDate, isTime, localToUtcIso, deadlineToUtcIso, localDateOf, localTimeOf, defaultDeadlineDate, formatDateHu,
} from './services/time.js';
import { config } from './config.js';

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const str = (v) => (v == null ? '' : String(v).trim());

// ---------------------------------------------------------------- Tagok

function choirsOfMember(id) {
  return getDb().prepare('SELECT choir FROM member_choirs WHERE member_id = ? ORDER BY choir').all(id).map((r) => r.choir);
}

export function serializeMember(row) {
  if (!row) return null;
  return {
    id: row.id,
    lastName: row.last_name,
    firstName: row.first_name,
    name: fullName(row),
    email: row.email,
    phone: row.phone,
    voicePart: row.voice_part,
    postalCode: row.postal_code,
    homeCity: row.home_city,
    hasLocation: row.home_lat != null,
    isAdmin: Boolean(row.is_admin),
    isGuest: Boolean(row.is_guest),
    active: Boolean(row.active),
    choirs: choirsOfMember(row.id),
  };
}

export function fullName(row) {
  return [row.last_name, row.first_name].filter(Boolean).join(' ') || row.email;
}

export function getMember(id) {
  return serializeMember(getDb().prepare('SELECT * FROM members WHERE id = ?').get(id));
}

export function getMemberByEmail(email) {
  return serializeMember(getDb().prepare('SELECT * FROM members WHERE email = ?').get(str(email).toLowerCase()));
}

export function listMembers({ includeInactive = true } = {}) {
  const rows = getDb()
    .prepare(`SELECT * FROM members ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY last_name, first_name`)
    .all();
  return rows.map(serializeMember);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeMemberInput(input) {
  const m = {
    lastName: str(input.lastName),
    firstName: str(input.firstName),
    email: str(input.email).toLowerCase(),
    phone: str(input.phone),
    voicePart: str(input.voicePart),
    postalCode: str(input.postalCode),
    homeCity: str(input.homeCity),
    isAdmin: Boolean(input.isAdmin),
    isGuest: Boolean(input.isGuest),
    active: input.active === undefined ? true : Boolean(input.active),
    choirs: [...new Set((input.choirs || []).filter((c) => c in CHOIRS))],
  };
  // A kisegítő művész nem kórustag: csak azokra az eseményekre kap meghívást, amelyekre egyenként kijelöljük.
  if (m.isGuest) m.choirs = [];
  if (!EMAIL_RE.test(m.email)) throw new ValidationError(`Érvénytelen e-mail-cím: „${m.email}”`);
  if (!m.lastName && !m.firstName) throw new ValidationError('A név megadása kötelező.');
  if (m.choirs.length === 0 && !m.isAdmin && !m.isGuest) throw new ValidationError('Legalább egy énekkart meg kell adni (vagy jelöld kisegítő művésznek).');
  return m;
}

// A lakóhely kereséséhez használt szöveg (irányítószám + település); üres, ha nincs megadva.
export function memberGeoKey({ postalCode, homeCity }) {
  return [postalCode, homeCity].map((s) => str(s)).filter(Boolean).join(' ');
}

// Létrehoz vagy (e-mail alapján) frissít egy tagot. Visszaadja: { id, created }.
export function saveMember(input, id = null) {
  const m = normalizeMemberInput(input);
  const db = getDb();
  return tx(() => {
    const existing = id
      ? db.prepare('SELECT id FROM members WHERE id = ?').get(id)
      : db.prepare('SELECT id FROM members WHERE email = ?').get(m.email);
    if (id && !existing) throw Object.assign(new Error('A tag nem található.'), { status: 404 });
    const clash = db.prepare('SELECT id FROM members WHERE email = ? AND id != ?').get(m.email, existing?.id ?? -1);
    if (clash) throw new ValidationError(`Ez az e-mail-cím már egy másik taghoz tartozik: ${m.email}`);
    let memberId;
    if (existing) {
      memberId = existing.id;
      db.prepare(`UPDATE members SET last_name=?, first_name=?, email=?, phone=?, voice_part=?, postal_code=?, home_city=?, is_admin=?, is_guest=?, active=?, updated_at=? WHERE id=?`)
        .run(m.lastName, m.firstName, m.email, m.phone, m.voicePart, m.postalCode, m.homeCity, m.isAdmin ? 1 : 0, m.isGuest ? 1 : 0, m.active ? 1 : 0, nowIso(), memberId);
      // Ha a lakóhely megváltozott, a régi koordináta már nem érvényes – a háttérben újra megkeressük.
      db.prepare(`UPDATE members SET home_lat = NULL, home_lng = NULL, geo_key = NULL WHERE id = ? AND geo_key IS NOT ?`).run(memberId, memberGeoKey(m));
    } else {
      memberId = Number(db.prepare(`INSERT INTO members (last_name, first_name, email, phone, voice_part, postal_code, home_city, is_admin, is_guest, active) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(m.lastName, m.firstName, m.email, m.phone, m.voicePart, m.postalCode, m.homeCity, m.isAdmin ? 1 : 0, m.isGuest ? 1 : 0, m.active ? 1 : 0).lastInsertRowid);
    }
    db.prepare('DELETE FROM member_choirs WHERE member_id = ?').run(memberId);
    for (const c of m.choirs) db.prepare('INSERT INTO member_choirs (member_id, choir) VALUES (?, ?)').run(memberId, c);
    return { id: memberId, created: !existing };
  });
}

export function setMemberActive(id, active) {
  getDb().prepare('UPDATE members SET active = ?, updated_at = ? WHERE id = ?').run(active ? 1 : 0, nowIso(), id);
  if (!active) getDb().prepare('DELETE FROM sessions WHERE member_id = ?').run(id);
}

// Az ADMIN_EMAILS-ben felsorolt címek mindig adminok (és létrejönnek, ha még nincsenek).
export function ensureAdmins(emails) {
  for (const email of emails) {
    const existing = getDb().prepare('SELECT id FROM members WHERE email = ?').get(email);
    if (existing) {
      getDb().prepare('UPDATE members SET is_admin = 1, active = 1 WHERE id = ?').run(existing.id);
    } else {
      getDb().prepare(`INSERT INTO members (last_name, first_name, email, is_admin) VALUES ('Admin', '', ?, 1)`).run(email);
    }
  }
}

// ---------------------------------------------------------------- Események

function choirsOfEvent(id) {
  return getDb().prepare('SELECT choir FROM event_choirs WHERE event_id = ? ORDER BY choir').all(id).map((r) => r.choir);
}

export function isEventOpen(row, now = new Date()) {
  return row.status === 'published' && new Date(row.deadline_at) > new Date(now);
}

export function serializeEvent(row, now = new Date()) {
  if (!row) return null;
  const ev = {
    id: row.id,
    name: row.name,
    type: row.type,
    typeLabel: EVENT_TYPES[row.type] || row.type,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    endDate: row.end_date,
    startsAt: row.starts_at,
    country: row.country,
    city: row.city,
    address: row.address,
    venue: row.venue,
    isTour: Boolean(row.is_tour),
    deadlineAt: row.deadline_at,
    deadlineDate: localDateOf(row.deadline_at),
    deadlineTime: localTimeOf(row.deadline_at),
    dressRehearsalId: row.dress_rehearsal_id,
    notes: row.notes,
    scoresUrl: row.scores_url,
    isPublic: Boolean(row.is_public),
    publicDescription: row.public_description,
    ticketUrl: row.ticket_url,
    imageUpdatedAt: getDb().prepare('SELECT updated_at FROM event_images WHERE event_id = ?').get(row.id)?.updated_at || null,
    status: row.status,
    publishedAt: row.published_at,
    closedAt: row.closed_at,
    reportSentAt: row.report_sent_at,
    source: row.source,
    choirs: choirsOfEvent(row.id),
    inviteMode: row.invite_mode,
    accommodation: Boolean(row.accommodation),
    isOpen: isEventOpen(row, now),
  };
  ev.mapsUrl = mapsUrl(ev);
  return ev;
}

export function getEventRow(id) {
  return getDb().prepare('SELECT * FROM events WHERE id = ?').get(id);
}

export function getEvent(id, now) {
  return serializeEvent(getEventRow(id), now);
}

export function listEvents({ statuses = null, choirs = null } = {}, now) {
  const db = getDb();
  let rows = db.prepare('SELECT * FROM events ORDER BY starts_at, id').all();
  if (statuses) rows = rows.filter((r) => statuses.includes(r.status));
  let events = rows.map((r) => serializeEvent(r, now));
  if (choirs) events = events.filter((e) => e.choirs.some((c) => choirs.includes(c)));
  return events;
}

// Link (pl. a kották mappája): séma nélkül https:// elé kerül; csak http(s) link fogadható el.
export function normalizeUrl(value) {
  let s = str(value);
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  let url;
  try {
    url = new URL(s);
  } catch {
    url = null;
  }
  if (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) {
    throw new ValidationError(`Érvénytelen link: „${str(value)}” (pl. https://drive.google.com/…).`);
  }
  return url.href;
}

export function normalizeEventInput(input) {
  const e = {
    name: str(input.name),
    type: str(input.type),
    date: str(input.date),
    startTime: str(input.startTime),
    endTime: str(input.endTime),
    endDate: str(input.endDate),
    country: str(input.country),
    city: str(input.city),
    address: str(input.address),
    venue: str(input.venue),
    isTour: Boolean(input.isTour),
    deadlineDate: str(input.deadlineDate),
    deadlineTime: str(input.deadlineTime) || '23:59',
    dressRehearsalId: input.dressRehearsalId ? Number(input.dressRehearsalId) : null,
    notes: str(input.notes),
    scoresUrl: normalizeUrl(input.scoresUrl),
    choirs: [...new Set((input.choirs || []).filter((c) => c in CHOIRS))],
    inviteMode: input.inviteMode === 'selected' ? 'selected' : 'all',
    // null = a meglévő meghívotti lista változatlan marad (pl. naptárszinkronnál)
    invitees: Array.isArray(input.invitees) ? [...new Set(input.invitees.map(Number).filter(Number.isInteger))] : null,
    // Meghívott kisegítő művészek; null = változatlan.
    guests: Array.isArray(input.guests) ? [...new Set(input.guests.map(Number).filter(Number.isInteger))] : null,
    accommodation: Boolean(input.accommodation),
    // A honlapra kerülő nyilvános adatok; ha az isPublic hiányzik (pl. naptárszinkron), változatlanok maradnak.
    publicInfo: input.isPublic === undefined ? null : {
      isPublic: Boolean(input.isPublic),
      description: str(input.publicDescription),
      ticketUrl: normalizeUrl(input.ticketUrl),
    },
  };
  if (e.publicInfo && e.publicInfo.description.length > MAX_PUBLIC_DESCRIPTION) {
    throw new ValidationError(`A közönségnek szóló leírás legfeljebb ${MAX_PUBLIC_DESCRIPTION} karakter lehet.`);
  }
  if (!e.name) throw new ValidationError('Az esemény nevének megadása kötelező.');
  if (!(e.type in EVENT_TYPES)) throw new ValidationError('Érvénytelen eseménytípus.');
  if (!isDate(e.date)) throw new ValidationError(`Érvénytelen dátum: „${e.date}” (formátum: ÉÉÉÉ-HH-NN).`);
  if (e.startTime && !isTime(e.startTime)) throw new ValidationError(`Érvénytelen kezdési időpont: „${e.startTime}” (formátum: ÓÓ:PP).`);
  if (e.endTime && !isTime(e.endTime)) throw new ValidationError(`Érvénytelen befejezési időpont: „${e.endTime}”.`);
  if (e.endDate && !isDate(e.endDate)) throw new ValidationError(`Érvénytelen utolsó nap: „${e.endDate}” (formátum: ÉÉÉÉ-HH-NN).`);
  if (e.endDate && e.endDate < e.date) throw new ValidationError('Az utolsó nap nem lehet korábbi, mint az esemény kezdőnapja.');
  if (e.endDate === e.date) e.endDate = '';
  // Szálláskérés csak Nyíregyházán kívüli, több napos eseménynél – egyébként automatikusan kikapcsol.
  if (!accommodationAllowed(e)) e.accommodation = false;
  if (e.choirs.length === 0) throw new ValidationError('Legalább egy énekkart ki kell választani.');
  if (!e.deadlineDate) e.deadlineDate = defaultDeadlineDate(e.date, config.defaultDeadlineDays);
  if (!isDate(e.deadlineDate)) throw new ValidationError(`Érvénytelen visszajelzési határidő: „${e.deadlineDate}”.`);
  if (!isTime(e.deadlineTime)) throw new ValidationError('Érvénytelen határidő-időpont.');
  if (deadlineAfterStart(e)) {
    // Automatikusan számolt határidő (import, naptárszinkron) az esemény kezdetéhez igazodik; kézzel megadott: hiba.
    if (input.fitDeadline) fitDeadline(e);
    else throw new ValidationError(`A visszajelzési határidő nem lehet az esemény kezdete után (${formatDateHu(e.date, e.startTime)}). Adj meg korábbi határidőt.`);
  }
  if (e.type !== 'koncert') e.dressRehearsalId = null;
  if (e.inviteMode === 'selected' && e.invitees?.length === 0) throw new ValidationError('Legalább egy meghívott tagot ki kell jelölni.');
  return e;
}

// A visszajelzési határidő legkésőbb az esemény kezdete lehet (kezdési idő nélkül: az esemény napjának vége).
export function deadlineAfterStart(e) {
  return deadlineToUtcIso(e.deadlineDate, e.deadlineTime) > deadlineToUtcIso(e.date, e.startTime || '23:59');
}

export function fitDeadline(e) {
  if (!deadlineAfterStart(e)) return e;
  e.deadlineDate = e.date;
  e.deadlineTime = e.startTime || '23:59';
  return e;
}

export function getInvitees(eventId) {
  return getDb().prepare('SELECT member_id FROM event_invites WHERE event_id = ?').all(eventId).map((r) => r.member_id);
}

function writeInvitees(eventId, e) {
  const db = getDb();
  if (e.inviteMode === 'all') db.prepare('DELETE FROM event_invites WHERE event_id = ?').run(eventId);
  else if (e.invitees) {
    db.prepare('DELETE FROM event_invites WHERE event_id = ?').run(eventId);
    for (const m of e.invitees) db.prepare('INSERT OR IGNORE INTO event_invites (event_id, member_id) SELECT ?, id FROM members WHERE id = ?').run(eventId, m);
  }
}

export function getEventGuests(eventId) {
  return getDb().prepare('SELECT member_id FROM event_guests WHERE event_id = ?').all(eventId).map((r) => r.member_id);
}

function writeGuests(eventId, e) {
  if (!e.guests) return;
  const db = getDb();
  db.prepare('DELETE FROM event_guests WHERE event_id = ?').run(eventId);
  for (const m of e.guests) db.prepare('INSERT OR IGNORE INTO event_guests (event_id, member_id) SELECT ?, id FROM members WHERE id = ? AND is_guest = 1').run(eventId, m);
}

// A kisegítő művész meghívásai a Tagok oldalról: a még meg nem tartott, nem lemondott események
// (piszkozatok is), mindegyiknél jelölve, hogy meg van-e hívva. A lezajlott eseményekhez nem nyúlunk.
function guestEventRows(now) {
  const today = localDateOf(new Date(now).toISOString());
  return getDb().prepare(`SELECT * FROM events WHERE status != 'cancelled' AND MAX(date, end_date) >= ? ORDER BY starts_at, id`).all(today);
}

function requireGuest(memberId) {
  const row = getDb().prepare('SELECT is_guest FROM members WHERE id = ?').get(memberId);
  if (!row) throw new ValidationError('A tag nem található.');
  if (!row.is_guest) throw new ValidationError('Eseményenként csak kisegítő művészt lehet meghívni; a kórustagok a kórusuk eseményeire kapnak meghívást.');
}

export function guestEventOptions(memberId, now = new Date()) {
  requireGuest(memberId);
  const invited = new Set(getDb().prepare('SELECT event_id FROM event_guests WHERE member_id = ?').all(memberId).map((r) => r.event_id));
  return guestEventRows(now).map((row) => {
    const ev = serializeEvent(row, now);
    return {
      id: ev.id, name: ev.name, type: ev.type, typeLabel: ev.typeLabel, date: ev.date, endDate: ev.endDate,
      startTime: ev.startTime, endTime: ev.endTime, city: ev.city, venue: ev.venue, choirs: ev.choirs,
      status: ev.status, isOpen: ev.isOpen, deadlineAt: ev.deadlineAt, dressRehearsalId: ev.dressRehearsalId, invited: invited.has(ev.id),
    };
  });
}

// A kijelölt eseményekre meghívja, a többi (közelgő) eseményről leveszi. Visszaadja a változást.
export function setGuestEvents(memberId, eventIds, now = new Date()) {
  requireGuest(memberId);
  if (!Array.isArray(eventIds)) throw new ValidationError('Hiányzik az események listája.');
  const wanted = new Set(eventIds.map(Number));
  const db = getDb();
  return tx(() => {
    const invited = new Set(db.prepare('SELECT event_id FROM event_guests WHERE member_id = ?').all(memberId).map((r) => r.event_id));
    const added = [];
    const removed = [];
    for (const { id } of guestEventRows(now)) {
      if (wanted.has(id) && !invited.has(id)) {
        db.prepare('INSERT OR IGNORE INTO event_guests (event_id, member_id) VALUES (?, ?)').run(id, memberId);
        added.push(id);
      } else if (!wanted.has(id) && invited.has(id)) {
        db.prepare('DELETE FROM event_guests WHERE event_id = ? AND member_id = ?').run(id, memberId);
        removed.push(id);
      }
    }
    return { added, removed };
  });
}

export function upcomingGuestInviteCounts(now = new Date()) {
  const today = localDateOf(new Date(now).toISOString());
  return new Map(getDb().prepare(`SELECT eg.member_id, COUNT(*) AS n FROM event_guests eg JOIN events e ON e.id = eg.event_id
    WHERE e.status != 'cancelled' AND MAX(e.date, e.end_date) >= ? GROUP BY eg.member_id`).all(today).map((r) => [r.member_id, r.n]));
}

const MAX_PUBLIC_DESCRIPTION = 5000;

function writePublicInfo(eventId, e) {
  if (!e.publicInfo) return;
  getDb().prepare('UPDATE events SET is_public = ?, public_description = ?, ticket_url = ? WHERE id = ?')
    .run(e.publicInfo.isPublic ? 1 : 0, e.publicInfo.description, e.publicInfo.ticketUrl, eventId);
}

// ---------------------------------------------------------------- Plakát / kép a honlapra

const IMAGE_TYPES = [
  { mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// A fájl típusát a tartalmából állapítjuk meg (a feltöltő által megadott típus nem megbízható).
export function setEventImage(eventId, buffer, fileName = '', now = new Date()) {
  if (!getEventRow(eventId)) throw Object.assign(new Error('Az esemény nem található.'), { status: 404 });
  if (!buffer?.length) throw new ValidationError('Nem érkezett kép.');
  if (buffer.length > MAX_IMAGE_BYTES) throw new ValidationError('A kép legfeljebb 5 MB lehet.');
  const type = IMAGE_TYPES.find((t) => buffer.length > 12 && t.test(buffer));
  if (!type) throw new ValidationError('Csak JPG, PNG vagy WebP képet lehet feltölteni.');
  const db = getDb();
  tx(() => {
    db.prepare(`INSERT INTO event_images (event_id, mime, data, file_name, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(event_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, file_name = excluded.file_name, updated_at = excluded.updated_at`)
      .run(eventId, type.mime, buffer, str(fileName).slice(0, 200), nowIso(now));
    db.prepare('UPDATE events SET updated_at = ? WHERE id = ?').run(nowIso(now), eventId);
  });
}

export function getEventImage(eventId) {
  return getDb().prepare('SELECT mime, data, file_name AS fileName, updated_at AS updatedAt FROM event_images WHERE event_id = ?').get(eventId) || null;
}

export function deleteEventImage(eventId, now = new Date()) {
  const db = getDb();
  tx(() => {
    if (db.prepare('DELETE FROM event_images WHERE event_id = ?').run(eventId).changes) {
      db.prepare('UPDATE events SET updated_at = ? WHERE id = ?').run(nowIso(now), eventId);
    }
  });
}

function eventColumns(e) {
  return {
    name: e.name,
    type: e.type,
    date: e.date,
    start_time: e.startTime,
    end_time: e.endTime,
    end_date: e.endDate,
    accommodation: e.accommodation ? 1 : 0,
    starts_at: localToUtcIso(e.date, e.startTime || '00:00'),
    country: e.country,
    city: e.city,
    address: e.address,
    venue: e.venue,
    is_tour: e.isTour ? 1 : 0,
    deadline_at: deadlineToUtcIso(e.deadlineDate, e.deadlineTime),
    dress_rehearsal_id: e.dressRehearsalId,
    notes: e.notes,
    scores_url: e.scoresUrl,
    invite_mode: e.inviteMode,
  };
}

function checkDressRehearsal(e, selfId = null) {
  if (!e.dressRehearsalId) return;
  const dr = getEventRow(e.dressRehearsalId);
  if (!dr || dr.type !== 'foproba' || dr.id === selfId) throw new ValidationError('A kiválasztott főpróba nem található.');
}

// Koncerthez automatikusan a legközelebbi, legfeljebb 14 nappal korábbi, közös kórusú főpróbát ajánlja.
export function suggestDressRehearsal(e, selfId = null) {
  const startsAt = localToUtcIso(e.date, e.startTime || '23:59');
  const from = new Date(new Date(startsAt).getTime() - 14 * 86400000).toISOString();
  const rows = getDb()
    .prepare(`SELECT * FROM events WHERE type = 'foproba' AND status != 'cancelled' AND starts_at <= ? AND starts_at >= ? AND id != ? ORDER BY starts_at DESC, id DESC`)
    .all(startsAt, from, selfId ?? -1);
  const match = rows.find((r) => choirsOfEvent(r.id).some((c) => e.choirs.includes(c)));
  return match ? match.id : null;
}

const sameName = (a, b) => String(a || '').toLowerCase().replace(/\s+/g, ' ').trim() === String(b || '').toLowerCase().replace(/\s+/g, ' ').trim();

// Ugyanaz az esemény, ha a neve (kis-/nagybetűtől és szóközöktől eltekintve), napja és kezdési ideje egyezik,
// és van közös kórusa. Importnál ez véd a duplikálás ellen.
export function findDuplicateEvent({ name, date, startTime, choirs }) {
  const rows = getDb().prepare('SELECT * FROM events WHERE date = ? AND start_time = ? ORDER BY id').all(date, startTime || '');
  return rows.find((r) => sameName(r.name, name) && choirsOfEvent(r.id).some((c) => choirs.includes(c))) || null;
}

export function createEvent(input, { source = 'manual', externalUid = null, externalData = null, externalSource = null, autoLinkDressRehearsal = true } = {}) {
  const e = normalizeEventInput(input);
  if (e.inviteMode === 'selected' && !e.invitees) throw new ValidationError('Legalább egy meghívott tagot ki kell jelölni.');
  if (e.type === 'koncert' && !e.dressRehearsalId && autoLinkDressRehearsal) e.dressRehearsalId = suggestDressRehearsal(e);
  checkDressRehearsal(e);
  const cols = eventColumns(e);
  const db = getDb();
  return tx(() => {
    const keys = Object.keys(cols);
    const id = Number(db.prepare(`INSERT INTO events (${keys.join(',')}, source, external_uid, external_data, external_source) VALUES (${keys.map(() => '?').join(',')}, ?, ?, ?, ?)`)
      .run(...Object.values(cols), source, externalUid, externalData ? JSON.stringify(externalData) : null, externalSource).lastInsertRowid);
    for (const c of e.choirs) db.prepare('INSERT INTO event_choirs (event_id, choir) VALUES (?, ?)').run(id, c);
    writeInvitees(id, e);
    writeGuests(id, e);
    writePublicInfo(id, e);
    return id;
  });
}

// Visszaadja, hogy változott-e lényeges adat (dátum, idő, helyszín) – erről értesítést lehet küldeni –,
// hogy új vagy módosult-e a kották linkje, valamint hogy kik kerültek ki a meghívottak közül, illetve kik kerültek be.
export function updateEvent(id, input, now = new Date()) {
  const before = getEventRow(id);
  if (!before) throw Object.assign(new Error('Az esemény nem található.'), { status: 404 });
  const e = normalizeEventInput(input);
  if (e.inviteMode === 'selected' && !e.invitees && before.invite_mode !== 'selected') {
    throw new ValidationError('Legalább egy meghívott tagot ki kell jelölni.');
  }
  const invitedBefore = new Set(eligibleMembers(id).map((m) => m.id));
  checkDressRehearsal(e, id);
  const cols = eventColumns(e);
  const db = getDb();
  tx(() => {
    const keys = Object.keys(cols);
    db.prepare(`UPDATE events SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...Object.values(cols), nowIso(now), id);
    db.prepare('DELETE FROM event_choirs WHERE event_id = ?').run(id);
    for (const c of e.choirs) db.prepare('INSERT INTO event_choirs (event_id, choir) VALUES (?, ?)').run(id, c);
    writeInvitees(id, e);
    writeGuests(id, e);
    writePublicInfo(id, e);
    // Ha a határidőt kitolták, az esemény újra nyitottá válik.
    if (before.closed_at && new Date(cols.deadline_at) > new Date(now)) {
      db.prepare('UPDATE events SET closed_at = NULL, report_sent_at = NULL WHERE id = ?').run(id);
    }
  });
  const keyFields = ['date', 'end_date', 'start_time', 'end_time', 'country', 'city', 'address', 'venue'];
  const invitedAfter = new Set(eligibleMembers(id).map((m) => m.id));
  return {
    importantChange: keyFields.some((k) => before[k] !== cols[k]),
    scoresChanged: Boolean(cols.scores_url) && before.scores_url !== cols.scores_url,
    removed: [...invitedBefore].filter((m) => !invitedAfter.has(m)),
    added: [...invitedAfter].filter((m) => !invitedBefore.has(m)),
  };
}

export function deleteEvent(id) {
  const db = getDb();
  tx(() => {
    // Ha a honlapon is megjelent, a szinkron onnan is leveszi.
    const row = db.prepare('SELECT wp_event_id, wp_media_id FROM events WHERE id = ?').get(id);
    if (row?.wp_event_id) {
      db.prepare('INSERT OR REPLACE INTO wp_deletions (wp_event_id, wp_media_id, created_at) VALUES (?, ?, ?)').run(row.wp_event_id, row.wp_media_id, nowIso());
    }
    db.prepare('DELETE FROM events WHERE id = ?').run(id);
  });
}

// Lejárt határidejű eseményt nem teszünk közzé: az ütemező azonnal lezárná, a tagok a „Sajnáljuk…” üzenetet kapnák, és kimenne a riport.
export function deadlinePassed(deadlineAt, now = new Date()) {
  return new Date(deadlineAt) <= now;
}

export function assertPublishable(row, now = new Date()) {
  if (deadlinePassed(row.deadline_at, now)) {
    throw new ValidationError(`„${row.name}”: a visszajelzési határidő már lejárt – állíts be későbbi határidőt, és utána tedd közzé.`);
  }
}

export function setEventStatus(id, status, now = new Date()) {
  const db = getDb();
  if (status === 'published') {
    db.prepare(`UPDATE events SET status = 'published', published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?`).run(nowIso(now), nowIso(now), id);
  } else {
    db.prepare('UPDATE events SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(now), id);
  }
}

// Az eseményre meghívott tagok: az érintett kórus(ok) aktív tagjai – „csak kijelöltek” módban
// közülük csak a kijelöltek –, valamint az egyenként meghívott kisegítő művészek.
// Csak ők kapnak értesítést, és csak ők jelezhetnek vissza.
const INVITED_WHERE = `m.active = 1 AND (
    (m.is_guest = 0
      AND EXISTS (SELECT 1 FROM member_choirs mc JOIN event_choirs ec ON ec.choir = mc.choir WHERE mc.member_id = m.id AND ec.event_id = $event)
      AND ((SELECT invite_mode FROM events WHERE id = $event) = 'all'
        OR EXISTS (SELECT 1 FROM event_invites ei WHERE ei.event_id = $event AND ei.member_id = m.id)))
    OR (m.is_guest = 1 AND EXISTS (SELECT 1 FROM event_guests eg WHERE eg.event_id = $event AND eg.member_id = m.id)))`;

export function eligibleMembers(eventId) {
  return getDb().prepare(`SELECT m.* FROM members m WHERE ${INVITED_WHERE} ORDER BY m.last_name, m.first_name`).all({ event: eventId });
}

export function isEligible(eventId, memberId) {
  return Boolean(getDb().prepare(`SELECT 1 FROM members m WHERE m.id = $member AND ${INVITED_WHERE}`).get({ event: eventId, member: memberId }));
}

export function getResponse(eventId, memberId) {
  return getDb().prepare('SELECT * FROM responses WHERE event_id = ? AND member_id = ?').get(eventId, memberId) || null;
}

export function responsesByMember(eventId) {
  const map = new Map();
  for (const r of getDb().prepare('SELECT * FROM responses WHERE event_id = ?').all(eventId)) map.set(r.member_id, r);
  return map;
}

export function eventStats(eventId) {
  const members = eligibleMembers(eventId);
  const responses = responsesByMember(eventId);
  const stats = { total: members.length, yes: 0, no: 0, maybe: 0, none: 0 };
  for (const m of members) {
    const r = responses.get(m.id);
    stats[r ? r.status : 'none']++;
  }
  return stats;
}

// ---------------------------------------------------------------- Beállítások

export function getSetting(key, fallback) {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}

export function setSetting(key, value) {
  getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}

export function reportRecipients() {
  return getSetting('reportRecipients', config.reportRecipients);
}
