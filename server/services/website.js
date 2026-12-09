// Honlap-szinkron: a nyilvánosnak jelölt, közzétett események a honlapra (WordPress + The Events Calendar) kerülnek.
//
// - Csak a saját (a kórusapp WordPress-felhasználója által létrehozott) eseményeket kezeli; a kézzel felvitteket nem.
// - Közzétett + nyilvános → megjelenik a honlapon; lemondott → „ELMARAD:” előtaggal marad;
//   piszkozat / nem nyilvános → a honlapon piszkozat lesz (rejtett); az appból törölt → a honlapon a lomtárba kerül.
// - Egy esemény akkor kerül újra küldésre, ha a módosításszámlálója (wp_rev) változott a legutóbbi sikeres küldés óta.
import { DateTime } from 'luxon';
import { getDb, nowIso } from '../db.js';
import { config, websiteEnabled } from '../config.js';
import { CHOIRS, EVENT_TYPES } from '../../shared/constants.js';
import { getEventImage } from '../models.js';
import { TZ } from './time.js';
import { esc } from './mailer.js';

const DEFAULT_LENGTH_MINUTES = 90;
const TIMEOUT_MS = 30000;
// Saját azonosító, hogy a honlap tárhelyének bot-védelme felismerje (és szükség esetén engedélyezni lehessen).
const USER_AGENT = 'CantemusKorusapp/1.0 (+https://korus.cantemus.hu)';

class WebsiteError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function wp(path, { method = 'GET', json, body, headers = {} } = {}) {
  const auth = Buffer.from(`${config.website.user}:${config.website.appPassword}`).toString('base64');
  let res;
  try {
    res = await fetch(`${config.website.url}/wp-json${path}`, {
      method,
      headers: { Authorization: `Basic ${auth}`, Accept: 'application/json', 'User-Agent': USER_AGENT, ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: json ? JSON.stringify(json) : body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new WebsiteError(`A honlap nem érhető el (${err.name === 'TimeoutError' ? 'időtúllépés' : err.message}).`, 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = data?.message ? String(data.message).replace(/<[^>]+>/g, '') : `HTTP ${res.status}`;
    const msg = res.status === 401 || res.status === 403
      ? `A honlap elutasította a kérést (${detail}). Ellenőrizd a WordPress-felhasználót és az alkalmazásjelszót.`
      : `A honlap hibát jelzett: ${detail}`;
    throw new WebsiteError(msg, res.status);
  }
  return data;
}

const norm = (s) => String(s || '').toLocaleLowerCase('hu').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Kapcsolatonkénti gyorsítótár (helyszínek, kategóriák, saját felhasználó) – egy szinkronfuttatás idejére.
function createContext() {
  let venues = null;
  let categories = null;
  let me = null;
  return {
    async me() {
      me ??= await wp('/wp/v2/users/me');
      return me;
    },
    async venues() {
      if (!venues) {
        venues = [];
        for (let page = 1; page <= 20; page++) {
          let data;
          try {
            data = await wp(`/tribe/events/v1/venues?per_page=50&page=${page}`);
          } catch (err) {
            if (err.status === 404 || err.status === 400) break; // nincs több oldal / még nincs helyszín
            throw err;
          }
          venues.push(...(data.venues || []));
          if (!data.total_pages || page >= data.total_pages) break;
        }
      }
      return venues;
    },
    async categories() {
      if (!categories) {
        const data = await wp('/tribe/events/v1/categories?per_page=100').catch((err) => {
          if (err.status === 404) return { categories: [] };
          throw err;
        });
        categories = data.categories || [];
      }
      return categories;
    },
    addVenue(v) {
      venues?.push(v);
    },
  };
}

// A helyszínt név alapján a honlap meglévő helyszínei közül választjuk (írásjelektől, kis-/nagybetűtől eltekintve); ha nincs, létrehozzuk.
async function venueId(ctx, row) {
  const name = row.venue || row.city;
  if (!name) return null;
  const found = (await ctx.venues()).find((v) => norm(v.venue) === norm(name));
  if (found) return found.id;
  const created = await wp('/tribe/events/v1/venues', {
    method: 'POST',
    json: { venue: name, address: row.address || '', city: row.city || '', country: row.country || '', status: 'publish' },
  });
  ctx.addVenue(created);
  return created.id;
}

// Kategóriát nem hozunk létre (a Szerző szerepkör nem is tud): a meglévők közül a típus (pl. „Koncert”) és a kórus neve szerintit választjuk.
async function categoryIds(ctx, row) {
  const choirs = getDb().prepare('SELECT choir FROM event_choirs WHERE event_id = ?').all(row.id).map((c) => CHOIRS[c.choir]);
  const wanted = new Set([EVENT_TYPES[row.type], ...choirs].filter(Boolean).map(norm));
  return (await ctx.categories()).filter((c) => wanted.has(norm(c.name))).map((c) => c.id);
}

export function eventTimes(row) {
  const lastDay = row.end_date && row.end_date > row.date ? row.end_date : row.date;
  if (!row.start_time) {
    return { all_day: true, start_date: `${row.date} 00:00:00`, end_date: `${lastDay} 23:59:59` };
  }
  const start = DateTime.fromISO(`${row.date}T${row.start_time}`, { zone: TZ });
  let end = row.end_time ? DateTime.fromISO(`${lastDay}T${row.end_time}`, { zone: TZ }) : null;
  if (!end || end <= start) end = start.plus({ minutes: DEFAULT_LENGTH_MINUTES });
  const fmt = (d) => d.toFormat('yyyy-MM-dd HH:mm:ss');
  return { all_day: false, start_date: fmt(start), end_date: fmt(end) };
}

export function descriptionHtml(row) {
  const parts = [];
  if (row.status === 'cancelled') parts.push('<p><strong>Az esemény elmarad.</strong></p>');
  const text = String(row.public_description || '').replace(/\r\n?/g, '\n').trim();
  for (const para of text ? text.split(/\n\s*\n/) : []) parts.push(`<p>${esc(para.trim()).replace(/\n/g, '<br>')}</p>`);
  if (row.ticket_url && row.status !== 'cancelled') parts.push(`<p><a href="${esc(row.ticket_url)}" target="_blank" rel="noopener">🎟️ Jegyvásárlás</a></p>`);
  return parts.join('\n');
}

export async function eventPayload(ctx, row) {
  const venue = await venueId(ctx, row);
  return {
    title: row.status === 'cancelled' ? `ELMARAD: ${row.name}` : row.name,
    status: config.website.eventStatus,
    ...eventTimes(row),
    timezone: TZ,
    description: descriptionHtml(row),
    ...(venue ? { venue } : {}),
    categories: await categoryIds(ctx, row),
    website: row.status === 'cancelled' ? '' : row.ticket_url || '',
    hide_from_listings: false,
  };
}

// A honlapon ugyanarra a napra, hasonló időpontra kézzel felvitt esemény – valószínűleg ugyanaz (duplikáció).
async function findManualTwin(ctx, row) {
  const me = await ctx.me();
  const data = await wp(`/tribe/events/v1/events?per_page=50&start_date=${row.date}%2000:00:00&end_date=${row.date}%2023:59:59`).catch(() => ({ events: [] }));
  const start = row.start_time ? Number(row.start_time.slice(0, 2)) * 60 + Number(row.start_time.slice(3, 5)) : null;
  return (data.events || []).find((e) => {
    if (String(e.author) === String(me.id) || Number(e.id) === Number(row.wp_event_id)) return false;
    if (start == null || e.all_day) return true;
    const m = /(\d{2}):(\d{2})/.exec(String(e.start_date).slice(11));
    return !m || Math.abs(Number(m[1]) * 60 + Number(m[2]) - start) <= 60;
  }) || null;
}

const htmlDecode = (s) => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Plakát: ha változott, új médiafájlként töltjük fel (a régit töröljük), majd beállítjuk kiemelt képnek.
// A kiemelt képet minden mentés után újra be kell állítani, mert a naptárbővítmény a módosításkor törli, ha nem kapja meg.
async function syncImage(row, wpEventId) {
  const img = getEventImage(row.id);
  const key = img ? img.updatedAt : '';
  let mediaId = row.wp_media_id || null;
  const changed = key !== row.wp_image_key;
  if (changed) {
    mediaId = null;
    if (img) {
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[img.mime] || 'jpg';
      const media = await wp('/wp/v2/media', {
        method: 'POST',
        body: Buffer.from(img.data),
        headers: { 'Content-Type': img.mime, 'Content-Disposition': `attachment; filename="esemeny-${row.id}-${Date.now()}.${ext}"` },
      });
      mediaId = media.id;
    }
  }
  await wp(`/wp/v2/tribe_events/${wpEventId}`, { method: 'POST', json: { featured_media: mediaId || 0 } });
  if (changed && row.wp_media_id && row.wp_media_id !== mediaId) {
    await wp(`/wp/v2/media/${row.wp_media_id}?force=true`, { method: 'DELETE' }).catch(() => {}); // a régi kép törlése nem kritikus
  }
  return changed ? { mediaId, key } : {};
}

const eventEnded = (row, now) => (row.end_date && row.end_date > row.date ? row.end_date : row.date) < DateTime.fromJSDate(now).setZone(TZ).toISODate();

async function syncEvent(ctx, row, now) {
  const db = getDb();
  const visible = row.is_public && ['published', 'cancelled'].includes(row.status);
  if (!visible) {
    // Már nem nyilvános (vagy piszkozat lett): a honlapon elrejtjük, de nem töröljük – visszakapcsoláskor ugyanaz frissül.
    if (row.wp_event_id) {
      await wp(`/tribe/events/v1/events/${row.wp_event_id}`, { method: 'POST', json: { status: 'draft' } }).catch((err) => {
        if (![404, 410].includes(err.status)) throw err;
      });
    }
    return { action: row.wp_event_id ? 'hidden' : 'skipped' };
  }
  // Múltbeli eseményt utólag nem teszünk fel (a már kint lévőt viszont frissítjük).
  if (!row.wp_event_id && eventEnded(row, now)) return { action: 'skipped' };

  const payload = await eventPayload(ctx, row);
  let wpEvent = null;
  if (row.wp_event_id) {
    wpEvent = await wp(`/tribe/events/v1/events/${row.wp_event_id}`, { method: 'POST', json: payload }).catch((err) => {
      if ([404, 410].includes(err.status)) return null; // a honlapon közben törölték: újat hozunk létre
      throw err;
    });
    if (wpEvent?.status === 'trash') wpEvent = null;
  }
  let warning = row.wp_warning;
  if (!wpEvent) {
    const twin = await findManualTwin(ctx, row);
    warning = twin ? `A honlapon ugyanerre az időpontra van egy kézzel felvitt esemény is: „${htmlDecode(twin.title)}”. Ha ugyanaz, a honlapon töröld a kézzel felvittet, különben kétszer jelenik meg.` : '';
    wpEvent = await wp('/tribe/events/v1/events', { method: 'POST', json: payload });
    db.prepare(`UPDATE events SET wp_event_id = ?, wp_media_id = NULL, wp_image_key = '' WHERE id = ?`).run(wpEvent.id, row.id);
    row = { ...row, wp_event_id: wpEvent.id, wp_media_id: null, wp_image_key: '' };
  }
  const image = await syncImage(row, wpEvent.id);
  if ('mediaId' in image) db.prepare('UPDATE events SET wp_media_id = ?, wp_image_key = ? WHERE id = ?').run(image.mediaId, image.key, row.id);
  db.prepare('UPDATE events SET wp_url = ?, wp_warning = ? WHERE id = ?').run(wpEvent.url || '', warning || '', row.id);
  return { action: 'saved' };
}

async function processDeletions() {
  const db = getDb();
  for (const d of db.prepare('SELECT * FROM wp_deletions ORDER BY created_at').all()) {
    try {
      await wp(`/tribe/events/v1/events/${d.wp_event_id}`, { method: 'DELETE' }).catch((err) => {
        if (![404, 410].includes(err.status)) throw err;
      });
      if (d.wp_media_id) await wp(`/wp/v2/media/${d.wp_media_id}?force=true`, { method: 'DELETE' }).catch(() => {});
      db.prepare('DELETE FROM wp_deletions WHERE wp_event_id = ?').run(d.wp_event_id);
    } catch (err) {
      console.error(`Honlap: a törölt esemény (#${d.wp_event_id}) levétele nem sikerült:`, err.message);
    }
  }
}

let running = null;
let kickQueued = false;

// Szinkron: a változott események (vagy egy adott esemény) küldése. Egyszerre csak egy futás megy; a többi megvárja.
export async function syncWebsite({ eventId = null, now = new Date() } = {}) {
  if (!websiteEnabled()) return { enabled: false, saved: 0, hidden: 0, failed: 0 };
  while (running) await running.catch(() => {});
  running = runSync(eventId, now);
  try {
    return await running;
  } finally {
    running = null;
  }
}

async function runSync(eventId, now) {
  const result = { enabled: true, saved: 0, hidden: 0, failed: 0 };
  const db = getDb();
  await processDeletions();
  const ctx = createContext();
  const rows = eventId != null
    ? db.prepare('SELECT * FROM events WHERE id = ?').all(eventId)
    : db.prepare(`SELECT * FROM events WHERE (is_public = 1 OR wp_event_id IS NOT NULL) AND (wp_synced_rev IS NULL OR wp_rev != wp_synced_rev) ORDER BY starts_at`).all();
  for (const row of rows) {
    try {
      const { action } = await syncEvent(ctx, row, now);
      if (action === 'saved') result.saved++;
      if (action === 'hidden') result.hidden++;
      // A küldés közbeni módosítás (nagyobb wp_rev) a következő futáskor megy ki.
      db.prepare(`UPDATE events SET wp_synced_rev = ?, wp_synced_at = ?, wp_sync_error = '' WHERE id = ?`).run(row.wp_rev, nowIso(), row.id);
    } catch (err) {
      result.failed++;
      db.prepare('UPDATE events SET wp_sync_error = ? WHERE id = ?').run(err.message, row.id);
      console.error(`Honlap-szinkron hiba (esemény #${row.id}):`, err.message);
    }
  }
  return result;
}

// Háttérben indítja a szinkront (pl. egy esemény mentése után), a választ nem várja meg. A közben érkező kérések egy futásba olvadnak.
export function kickWebsiteSync() {
  if (!websiteEnabled() || kickQueued) return;
  kickQueued = true;
  setImmediate(() => {
    kickQueued = false;
    syncWebsite().catch((err) => console.error('Honlap-szinkron hiba:', err.message));
  });
}

// Kapcsolatpróba a Beállítások oldalról: be tudunk-e lépni, és van-e jogunk eseményt létrehozni.
export async function checkWebsiteConnection() {
  if (!websiteEnabled()) {
    return { ok: false, enabled: false, message: 'A honlap-kapcsolat nincs beállítva (WEBSITE_URL, WEBSITE_USER, WEBSITE_APP_PASSWORD).' };
  }
  try {
    const me = await wp('/wp/v2/users/me?context=edit');
    const caps = me.capabilities || {};
    if (!caps.publish_tribe_events || !caps.upload_files) {
      return { ok: false, enabled: true, message: `Bejelentkezés rendben (${me.username || me.name}), de a felhasználó nem tehet közzé eseményt vagy nem tölthet fel képet. Adj neki „Szerző” szerepkört.` };
    }
    return { ok: true, enabled: true, message: `A kapcsolat működik: ${config.website.url} – felhasználó: ${me.username || me.name} (${(me.roles || []).join(', ')}).${config.website.eventStatus === 'draft' ? ' Próbaüzem: az események piszkozatként kerülnek fel.' : ''}` };
  } catch (err) {
    return { ok: false, enabled: true, message: err.message };
  }
}

// Az admin felületen megjelenő állapot.
export function websiteStatus(eventId) {
  const row = getDb().prepare('SELECT is_public, status, wp_event_id, wp_url, wp_rev, wp_synced_rev, wp_sync_error, wp_warning FROM events WHERE id = ?').get(eventId);
  if (!row) return null;
  return {
    enabled: websiteEnabled(),
    onWebsite: Boolean(row.wp_event_id) && Boolean(row.is_public) && ['published', 'cancelled'].includes(row.status),
    url: row.wp_url || null,
    pending: (Boolean(row.is_public) || Boolean(row.wp_event_id)) && (row.wp_synced_rev == null || row.wp_rev !== row.wp_synced_rev),
    error: row.wp_sync_error || null,
    warning: row.wp_warning || null,
    testMode: config.website.eventStatus === 'draft',
  };
}
