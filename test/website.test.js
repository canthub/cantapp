import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DateTime } from 'luxon';
import { openDb, getDb } from '../server/db.js';
import { config } from '../server/config.js';
import { saveMember, createEvent, updateEvent, getEvent, setEventStatus, deleteEvent, setEventImage, deleteEventImage } from '../server/models.js';
import { syncWebsite, websiteStatus, eventTimes, descriptionHtml, checkWebsiteConnection } from '../server/services/website.js';
import { TZ } from '../server/services/time.js';

// Ál-WordPress (The Events Calendar REST API) a tesztekhez.
const wp = { events: new Map(), venues: [], media: new Map(), nextId: 1000, auth: new Set(), fail: false, requests: [] };
let fake;
const inDays = (n) => DateTime.now().setZone(TZ).plus({ days: n }).toISODate();
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const base = { type: 'koncert', startTime: '19:00', endTime: '20:30', venue: 'Kodály Zoltán Általános Iskola, Kodály terem', city: 'Nyíregyháza', choirs: ['cantemus'], isPublic: true };
const wpEventOf = (id) => wp.events.get(getDb().prepare('SELECT wp_event_id FROM events WHERE id = ?').get(id).wp_event_id);

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(express.raw({ type: 'image/*', limit: '10mb' }));
  app.use((req, res, next) => {
    wp.auth.add(req.get('authorization'));
    wp.requests.push(`${req.method} ${req.path}`);
    if (wp.fail) return res.status(500).json({ code: 'x', message: 'Belső hiba' });
    next();
  });
  const r = '/wp-json/tribe/events/v1';
  app.get('/wp-json/wp/v2/users/me', (_q, s) => s.json({ id: 2, username: 'korusapp', roles: ['author'], capabilities: { publish_tribe_events: true, upload_files: true } }));
  app.get(`${r}/venues`, (_q, s) => s.json({ venues: wp.venues, total: wp.venues.length, total_pages: 1 }));
  app.post(`${r}/venues`, (q, s) => {
    const v = { id: wp.nextId++, ...q.body };
    wp.venues.push(v);
    s.status(201).json(v);
  });
  app.get(`${r}/categories`, (_q, s) => s.json({ categories: [{ id: 13, name: 'Koncert' }, { id: 33, name: 'Workshop' }, { id: 40, name: 'Cantemus Vegyeskar' }] }));
  app.get(`${r}/events`, (q, s) => {
    const day = String(q.query.start_date).slice(0, 10);
    s.json({ events: [...wp.events.values()].filter((e) => e.status !== 'trash' && e.start_date.startsWith(day)) });
  });
  app.post(`${r}/events`, (q, s) => {
    const id = wp.nextId++;
    const e = { id, author: '2', url: `https://honlap.example/event/${id}/`, ...q.body };
    wp.events.set(id, e);
    s.status(201).json(e);
  });
  app.post(`${r}/events/:id`, (q, s) => {
    const e = wp.events.get(Number(q.params.id));
    if (!e) return s.status(404).json({ code: 'rest_post_invalid_id', message: 'Nincs ilyen' });
    // Mint a valódi bővítmény: a módosítás törli a kiemelt képet, ha a kérés nem tartalmazza.
    e.featured_media = 0;
    Object.assign(e, q.body);
    s.json(e);
  });
  app.delete(`${r}/events/:id`, (q, s) => {
    const e = wp.events.get(Number(q.params.id));
    if (!e) return s.status(404).json({ message: 'Nincs ilyen' });
    e.status = 'trash';
    s.json(e);
  });
  app.post('/wp-json/wp/v2/media', (q, s) => {
    const id = wp.nextId++;
    wp.media.set(id, { type: q.get('content-type'), size: q.body.length, name: q.get('content-disposition') });
    s.status(201).json({ id, source_url: `https://honlap.example/media/${id}` });
  });
  app.post('/wp-json/wp/v2/tribe_events/:id', (q, s) => {
    const e = wp.events.get(Number(q.params.id));
    e.featured_media = q.body.featured_media;
    s.json({ id: e.id, featured_media: e.featured_media });
  });
  app.delete('/wp-json/wp/v2/media/:id', (q, s) => {
    wp.media.delete(Number(q.params.id));
    s.json({ deleted: true });
  });
  fake = app.listen(0);
  openDb(':memory:');
  saveMember({ lastName: 'Kovács', firstName: 'Anna', email: 'anna-web@x.hu', choirs: ['cantemus'] });
  wp.venues.push({ id: 1375, venue: 'Kodály Zoltán Általános Iskola Kodály terem' });
  Object.assign(config.website, { url: `http://127.0.0.1:${fake.address().port}`, user: 'korusapp', appPassword: 'abcd efgh ijkl', eventStatus: 'publish' });
});
after(() => fake?.close());

test('időpontok és leírás a honlap formátumában', () => {
  assert.deepEqual(eventTimes({ date: '2027-03-10', start_time: '19:00', end_time: '20:30', end_date: '' }),
    { all_day: false, start_date: '2027-03-10 19:00:00', end_date: '2027-03-10 20:30:00' });
  assert.deepEqual(eventTimes({ date: '2027-03-10', start_time: '19:00', end_time: '', end_date: '' }).end_date, '2027-03-10 20:30:00', 'befejezés nélkül 90 perc');
  assert.deepEqual(eventTimes({ date: '2027-03-10', start_time: '', end_time: '', end_date: '2027-03-12' }),
    { all_day: true, start_date: '2027-03-10 00:00:00', end_date: '2027-03-12 23:59:59' });
  assert.equal(eventTimes({ date: '2027-03-10', start_time: '10:00', end_time: '17:00', end_date: '2027-03-12' }).end_date, '2027-03-12 17:00:00');

  const html = descriptionHtml({ status: 'published', public_description: 'Első sor\nmásodik <b>sor</b>\n\nÚj bekezdés', ticket_url: 'https://jegy.example.hu/a?b=1&c=2' });
  assert.equal(html, '<p>Első sor<br>második &lt;b&gt;sor&lt;/b&gt;</p>\n<p>Új bekezdés</p>\n<p><a href="https://jegy.example.hu/a?b=1&amp;c=2" target="_blank" rel="noopener">🎟️ Jegyvásárlás</a></p>');
  assert.match(descriptionHtml({ status: 'cancelled', public_description: '', ticket_url: 'https://x.hu' }), /^<p><strong>Az esemény elmarad\.<\/strong><\/p>$/);
});

test('nyilvános, közzétett esemény: feltöltés a honlapra; változatlanul nem küldi újra', async () => {
  const id = createEvent({ ...base, name: 'Tavaszi koncert', date: inDays(30), publicDescription: 'Ajánló', ticketUrl: 'https://jegy.example.hu/t' });
  assert.equal((await syncWebsite()).saved, 0, 'a piszkozat nem kerül fel');
  assert.equal(wp.events.size, 0);

  setEventStatus(id, 'published');
  const r = await syncWebsite();
  assert.equal(r.saved, 1);
  const e = wpEventOf(id);
  assert.equal(e.title, 'Tavaszi koncert');
  assert.equal(e.status, 'publish');
  assert.equal(e.start_date, `${inDays(30)} 19:00:00`);
  assert.equal(e.timezone, 'Europe/Budapest');
  assert.equal(e.venue, 1375, 'a meglévő helyszínt név alapján (írásjelektől eltekintve) megtalálja');
  assert.deepEqual(e.categories.sort(), [13, 40], 'típus és kórus szerinti meglévő kategóriák');
  assert.equal(e.website, 'https://jegy.example.hu/t');
  assert.ok(wp.auth.has(`Basic ${Buffer.from('korusapp:abcd efgh ijkl').toString('base64')}`));
  const status = websiteStatus(id);
  assert.equal(status.onWebsite, true);
  assert.equal(status.url, e.url);
  assert.equal(status.pending, false);

  const before = wp.requests.length;
  assert.equal((await syncWebsite()).saved, 0, 'változás nélkül nem küld semmit');
  assert.equal(wp.requests.length, before);

  updateEvent(id, { ...getEvent(id), name: 'Tavaszi hangverseny', venue: 'Új helyszín' });
  assert.equal(websiteStatus(id).pending, true);
  await syncWebsite();
  assert.equal(wp.events.size, 1, 'ugyanazt az eseményt frissíti');
  assert.equal(wpEventOf(id).title, 'Tavaszi hangverseny');
  assert.ok(wp.venues.some((v) => v.venue === 'Új helyszín' && v.city === 'Nyíregyháza'), 'új helyszínt létrehoz');
});

test('ugyanabban az ezredmásodpercben történt módosítás sem vész el', async () => {
  const id = createEvent({ ...base, name: 'Gyors koncert', date: inDays(32) });
  await syncWebsite();
  assert.equal(websiteStatus(id).pending, false);
  // Az updated_at nem változik, csak az állapot: a változásszámláló ettől még jelzi.
  getDb().prepare(`UPDATE events SET status = 'published', updated_at = updated_at WHERE id = ?`).run(id);
  assert.equal(websiteStatus(id).pending, true);
  assert.equal((await syncWebsite()).saved, 1);
  assert.ok(wpEventOf(id));
  // A honlap-mezők írása (szinkron) nem számít módosításnak.
  assert.equal(websiteStatus(id).pending, false);
  assert.equal((await syncWebsite()).saved, 0);
});

test('plakát: feltöltés, csere, törlés', async () => {
  const id = createEvent({ ...base, name: 'Plakátos koncert', date: inDays(31) });
  setEventStatus(id, 'published');
  setEventImage(id, PNG, 'p.png');
  await syncWebsite();
  const first = wpEventOf(id).featured_media;
  assert.ok(wp.media.has(first));
  assert.equal(wp.media.get(first).type, 'image/png');

  await new Promise((r) => setTimeout(r, 5));
  setEventImage(id, PNG, 'p2.png');
  await syncWebsite();
  const second = wpEventOf(id).featured_media;
  assert.notEqual(second, first);
  assert.ok(!wp.media.has(first), 'a régi kép törlődik');

  // Más adat módosításakor a kép megmarad (a bővítmény törölné, ezért újra beállítjuk).
  updateEvent(id, { ...getEvent(id), name: 'Plakátos koncert (módosítva)' });
  await syncWebsite();
  assert.equal(wpEventOf(id).featured_media, second);

  deleteEventImage(id);
  await syncWebsite();
  assert.equal(wpEventOf(id).featured_media, 0);
  assert.ok(!wp.media.has(second));
});

test('lemondás, elrejtés, törlés', async () => {
  const id = createEvent({ ...base, name: 'Nyári koncert', date: inDays(40), ticketUrl: 'https://jegy.example.hu/ny' });
  setEventStatus(id, 'published');
  await syncWebsite();
  const wpId = wpEventOf(id).id;

  setEventStatus(id, 'cancelled');
  await syncWebsite();
  assert.equal(wp.events.get(wpId).title, 'ELMARAD: Nyári koncert');
  assert.equal(wp.events.get(wpId).website, '');

  setEventStatus(id, 'published');
  updateEvent(id, { ...getEvent(id), isPublic: false });
  await syncWebsite();
  assert.equal(wp.events.get(wpId).status, 'draft', 'nem nyilvános → a honlapon rejtett');
  assert.equal(websiteStatus(id).onWebsite, false);

  updateEvent(id, { ...getEvent(id), isPublic: true });
  await syncWebsite();
  assert.equal(wp.events.get(wpId).status, 'publish', 'visszakapcsolva ugyanaz jelenik meg újra');
  assert.equal(wp.events.get(wpId).title, 'Nyári koncert');

  setEventImage(id, PNG, 'p.png');
  await syncWebsite();
  const media = wp.events.get(wpId).featured_media;
  deleteEvent(id);
  await syncWebsite();
  assert.equal(wp.events.get(wpId).status, 'trash', 'az appból törölt esemény a honlapon a lomtárba kerül');
  assert.ok(!wp.media.has(media));
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM wp_deletions').get().n, 0);
});

test('múltbeli esemény nem kerül fel; a kézzel felvitt hasonló eseményre figyelmeztet', async () => {
  const past = createEvent({ ...base, name: 'Régi koncert', date: inDays(-3), deadlineDate: inDays(-10) });
  setEventStatus(past, 'published');
  await syncWebsite();
  assert.equal(getDb().prepare('SELECT wp_event_id FROM events WHERE id = ?').get(past).wp_event_id, null);

  const day = inDays(50);
  wp.events.set(1, { id: 1, author: '1', title: 'Cantemus &#8211; Karácsony', start_date: `${day} 19:30:00`, all_day: false, status: 'publish' });
  const id = createEvent({ ...base, name: 'Karácsonyi koncert', date: day });
  setEventStatus(id, 'published');
  await syncWebsite();
  assert.match(websiteStatus(id).warning, /kézzel felvitt esemény is: „Cantemus – Karácsony”/);
  assert.ok(wpEventOf(id), 'ettől még felkerül');
});

test('hiba esetén megjegyzi, és a következő futáskor újrapróbálja', async () => {
  const id = createEvent({ ...base, name: 'Őszi koncert', date: inDays(60) });
  setEventStatus(id, 'published');
  wp.fail = true;
  const r = await syncWebsite();
  assert.equal(r.failed, 1);
  assert.match(websiteStatus(id).error, /A honlap hibát jelzett: Belső hiba/);
  assert.equal((await checkWebsiteConnection()).ok, false);
  wp.fail = false;
  assert.equal((await syncWebsite()).saved, 1);
  assert.equal(websiteStatus(id).error, null);
  assert.match((await checkWebsiteConnection()).message, /A kapcsolat működik/);
});

test('beállítás nélkül nem küld semmit', async () => {
  const saved = config.website.appPassword;
  config.website.appPassword = '';
  try {
    assert.deepEqual(await syncWebsite(), { enabled: false, saved: 0, hidden: 0, failed: 0 });
    assert.equal((await checkWebsiteConnection()).enabled, false);
  } finally {
    config.website.appPassword = saved;
  }
});
