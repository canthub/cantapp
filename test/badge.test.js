import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import webpush from 'web-push';
import { openDb, getDb } from '../server/db.js';
import { saveMember } from '../server/models.js';
import { ensureVapidKeys, saveSubscription } from '../server/services/push.js';
import { notifyMembers } from '../server/services/notify.js';

const sent = [];
let anna;

before(() => {
  openDb(':memory:');
  ensureVapidKeys();
  anna = saveMember({ lastName: 'Kovács', firstName: 'Anna', email: 'anna-badge@x.hu', choirs: ['cantemus'] }).id;
  saveSubscription(anna, { endpoint: 'https://push.example.com/anna', keys: { p256dh: 'p', auth: 'a' } });
  // A valódi küldés helyett elkapjuk a push tartalmát.
  webpush.sendNotification = async (_sub, payload) => { sent.push(JSON.parse(payload)); };
});

test('a push értesítés tartalmazza az olvasatlanok számát (az app ikonjára)', async () => {
  await notifyMembers([anna], { kind: 'announce', title: 'Első', body: 'x', email: false });
  await notifyMembers([anna], { kind: 'announce', title: 'Második', body: 'y', email: false });
  assert.deepEqual(sent.map((p) => [p.title, p.badge]), [['Első', 1], ['Második', 2]]);

  getDb().prepare('UPDATE notifications SET read_at = ? WHERE member_id = ?').run(new Date().toISOString(), anna);
  await notifyMembers([anna], { kind: 'announce', title: 'Harmadik', body: 'z', email: false });
  assert.equal(sent.at(-1).badge, 1, 'az elolvasottak nem számítanak');
});
