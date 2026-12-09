import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, getDb } from '../server/db.js';
import { saveMember, createEvent, updateEvent, getEvent } from '../server/models.js';
import { importEventsTable } from '../server/services/importers.js';
import { createSession, SESSION_COOKIE } from '../server/auth.js';

const base = { type: 'koncert', date: '2027-03-10', startTime: '19:00', city: 'Nyíregyháza', venue: 'Kodály terem', choirs: ['cantemus'], deadlineDate: '2027-02-20' };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
let admin; let anna; let server; let url;

before(async () => {
  openDb(':memory:');
  admin = saveMember({ lastName: 'Admin', firstName: 'A', email: 'admin-public@x.hu', isAdmin: true, choirs: [] }).id;
  anna = saveMember({ lastName: 'Kovács', firstName: 'Anna', email: 'anna-public@x.hu', choirs: ['cantemus'] }).id;
  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  url = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server?.close());

const call = (method, path, member, { json, form } = {}) => fetch(`${url}${path}`, {
  method,
  headers: { 'X-Requested-With': 'cantapp', Cookie: `${SESSION_COOKIE}=${createSession(member).token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
  body: json ? JSON.stringify(json) : form,
});
const fileForm = (buf, name, type) => {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type }), name);
  return fd;
};

test('nyilvános adatok: mentés, link-ellenőrzés, és a részleges mentés nem írja felül', () => {
  const id = createEvent({ ...base, name: 'Tavaszi koncert', isPublic: true, publicDescription: 'Műsoron: Kodály, Bárdos.', ticketUrl: 'jegy.example.hu/tavasz' });
  let ev = getEvent(id);
  assert.equal(ev.isPublic, true);
  assert.equal(ev.publicDescription, 'Műsoron: Kodály, Bárdos.');
  assert.equal(ev.ticketUrl, 'https://jegy.example.hu/tavasz');
  assert.equal(ev.imageUpdatedAt, null);

  // Pl. a naptárszinkron nem küldi a nyilvános mezőket: ezek változatlanok maradnak.
  const { isPublic, publicDescription, ticketUrl, ...withoutPublic } = ev;
  updateEvent(id, { ...withoutPublic, venue: 'Kodály terem (új)' });
  ev = getEvent(id);
  assert.deepEqual([ev.isPublic, ev.publicDescription, ev.ticketUrl], [true, 'Műsoron: Kodály, Bárdos.', 'https://jegy.example.hu/tavasz']);

  updateEvent(id, { ...ev, isPublic: false });
  assert.equal(getEvent(id).isPublic, false);
  assert.equal(getEvent(id).publicDescription, 'Műsoron: Kodály, Bárdos.', 'a kikapcsolás nem törli a leírást');

  assert.equal(getEvent(createEvent({ ...base, name: 'Belső próba', type: 'proba' })).isPublic, false, 'alapból nem nyilvános');
  assert.throws(() => createEvent({ ...base, name: 'Rossz', isPublic: true, ticketUrl: 'javascript:alert(1)' }), /Érvénytelen link/);
  assert.throws(() => createEvent({ ...base, name: 'Hosszú', isPublic: true, publicDescription: 'x'.repeat(5001) }), /legfeljebb 5000/);
});

test('plakát feltöltése: csak admin, csak kép, a tartalma alapján', async () => {
  const id = createEvent({ ...base, name: 'Plakátos koncert', date: '2027-03-11', isPublic: true });
  const before = getDb().prepare('SELECT updated_at FROM events WHERE id = ?').get(id).updated_at;

  assert.equal((await call('PUT', `/admin/events/${id}/image`, anna, { form: fileForm(PNG, 'p.png', 'image/png') })).status, 403);

  // A kiterjesztés és a megadott típus nem számít: a tartalom dönt.
  const fake = await call('PUT', `/admin/events/${id}/image`, admin, { form: fileForm(Buffer.from('<svg onload=alert(1)>'.padEnd(80)), 'p.png', 'image/png') });
  assert.equal(fake.status, 400);
  assert.match((await fake.json()).error, /JPG, PNG vagy WebP/);

  const big = await call('PUT', `/admin/events/${id}/image`, admin, { form: fileForm(Buffer.alloc(5 * 1024 * 1024 + 1), 'b.jpg', 'image/jpeg') });
  assert.equal(big.status, 400);
  assert.match((await big.json()).error, /5 MB/);

  const ok = await call('PUT', `/admin/events/${id}/image`, admin, { form: fileForm(PNG, 'plakat.png', 'application/octet-stream') });
  assert.equal(ok.status, 200);
  assert.ok((await ok.json()).event.imageUpdatedAt);
  assert.notEqual(getDb().prepare('SELECT updated_at FROM events WHERE id = ?').get(id).updated_at, before, 'a képcsere módosításnak számít');

  const img = await call('GET', `/admin/events/${id}/image`, admin);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);
  assert.equal((await call('GET', `/admin/events/${id}/image`, anna)).status, 403, 'a tagok nem érik el az admin végpontot');

  assert.equal((await call('DELETE', `/admin/events/${id}/image`, admin)).status, 200);
  assert.equal(getEvent(id).imageUpdatedAt, null);
  assert.equal((await call('GET', `/admin/events/${id}/image`, admin)).status, 404);
});

test('az eseményűrlap mentése (API) a nyilvános mezőket is elmenti', async () => {
  const res = await call('POST', '/admin/events', admin, { json: { ...base, name: 'Űrlapos koncert', date: '2027-03-12', isPublic: true, publicDescription: 'Ajánló', ticketUrl: 'https://jegy.example.hu/x' } });
  assert.equal(res.status, 201);
  const { event } = await res.json();
  assert.deepEqual([event.isPublic, event.publicDescription, event.ticketUrl], [true, 'Ajánló', 'https://jegy.example.hu/x']);
});

test('táblázat import: „Nyilvános”, „Leírás a közönségnek”, „Jegyvásárlás linkje” oszlopok', async () => {
  const csv = 'Esemény neve;Dátum;Kezdés;Típus;Énekkar;Nyilvános;Leírás a közönségnek;Jegyvásárlás linkje\n'
    + 'Nyári koncert;2027-06-10;19:00;koncert;Cantemus;igen;Szabadtéri hangverseny;jegy.example.hu/nyar\n'
    + 'Nyári próba;2027-06-09;18:00;próba;Cantemus;;;\n';
  const r = await importEventsTable(Buffer.from(csv), 'p.csv');
  assert.deepEqual(r.errors, []);
  const row = (name) => getEvent(getDb().prepare('SELECT id FROM events WHERE name = ?').get(name).id);
  assert.deepEqual([row('Nyári koncert').isPublic, row('Nyári koncert').publicDescription, row('Nyári koncert').ticketUrl], [true, 'Szabadtéri hangverseny', 'https://jegy.example.hu/nyar']);
  assert.equal(row('Nyári próba').isPublic, false);
});
