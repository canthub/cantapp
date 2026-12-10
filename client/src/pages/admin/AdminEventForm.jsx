import { useEffect, useState } from 'react';
import { api, toast } from '../../api.js';
import { navigate } from '../../router.js';
import { CHOIRS, EVENT_TYPES, UNINVITED_MESSAGE, HOME_CITY, DEFAULT_DEADLINE_DAYS, GUESTS_LABEL, accommodationAllowed, isMultiDay } from '../../../../shared/constants.js';
import { TopBar, Spinner } from '../../components/ui.jsx';
import InvitePicker from '../../components/InvitePicker.jsx';
import PublicInfoFields from './PublicInfoFields.jsx';
import { formatDate, todayIso } from '../../util.js';

const EMPTY = {
  name: '', type: 'proba', date: '', startTime: '', endTime: '', country: 'Magyarország', city: '', address: '', venue: '',
  isTour: false, deadlineDate: '', deadlineTime: '23:59', dressRehearsalId: '', notes: '', choirs: [], inviteMode: 'all', invitees: [], guests: [],
  endDate: '', accommodation: false, scoresUrl: '', isPublic: false, publicDescription: '', ticketUrl: '',
};

function minusDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

export default function AdminEventForm({ id }) {
  const isNew = !id;
  const [form, setForm] = useState(isNew ? EMPTY : null);
  const [original, setOriginal] = useState(null);
  const [events, setEvents] = useState([]);
  const [members, setMembers] = useState([]);
  const [invitedBefore, setInvitedBefore] = useState([]);
  const [copyFrom, setCopyFrom] = useState('');
  const [geo, setGeo] = useState(null);
  const [roomTouched, setRoomTouched] = useState(!isNew);
  const [notifyChange, setNotifyChange] = useState(true);
  const [notifyScores, setNotifyScores] = useState(true);
  const [image, setImage] = useState({ file: null, remove: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deadlineTouched, setDeadlineTouched] = useState(!isNew);
  const [drTouched, setDrTouched] = useState(!isNew);

  useEffect(() => {
    api('/admin/events').then((d) => setEvents(d.events)).catch(() => {});
    api('/admin/members').then((d) => setMembers(d.members.filter((m) => m.active))).catch(() => {});
    if (!isNew) {
      api(`/admin/events/${id}`).then(({ event: e, rows }) => {
        const f = {
          name: e.name, type: e.type, date: e.date, startTime: e.startTime, endTime: e.endTime, country: e.country, city: e.city,
          address: e.address, venue: e.venue, isTour: e.isTour, deadlineDate: e.deadlineDate, deadlineTime: e.deadlineTime,
          dressRehearsalId: e.dressRehearsalId || '', notes: e.notes, choirs: e.choirs,
          inviteMode: e.inviteMode, invitees: e.invitees || [], guests: e.guests || [],
          endDate: e.endDate || '', accommodation: e.accommodation, scoresUrl: e.scoresUrl || '',
          isPublic: e.isPublic, publicDescription: e.publicDescription || '', ticketUrl: e.ticketUrl || '',
        };
        setInvitedBefore(rows.map((r) => r.memberId));
        setForm(f);
        setOriginal(e);
      }).catch((err) => setError(err.message));
    }
  }, [id, isNew]);

  // Új eseménynél a határidőt automatikusan 14 nappal az esemény elé állítjuk (amíg kézzel nem módosítják).
  useEffect(() => {
    if (form?.date && !deadlineTouched) setForm((f) => ({ ...f, deadlineDate: minusDays(f.date, DEFAULT_DEADLINE_DAYS) }));
  }, [form?.date, deadlineTouched]);

  // Meghívottak (vagy kisegítő művészek) kijelölésekor a tagok távolsága a helyszíntől (a gépelés után kis késleltetéssel).
  const hasGuests = members.some((m) => m.isGuest);
  useEffect(() => {
    if (!form || (form.inviteMode !== 'selected' && !hasGuests)) return undefined;
    const t = setTimeout(() => {
      api('/admin/geo/distances', { method: 'POST', body: { address: form.address, city: form.city, country: form.country } })
        .then(setGeo)
        .catch(() => setGeo(null));
    }, 700);
    return () => clearTimeout(t);
  }, [form?.inviteMode, form?.address, form?.city, form?.country, hasGuests]);

  // Szálláskérés: ha az esemény Nyíregyházán kívüli és több napos, új eseménynél alapból engedélyezett.
  const roomAllowed = form ? accommodationAllowed(form) : false;
  useEffect(() => {
    if (!form) return;
    if (!roomAllowed && form.accommodation) setForm((f) => ({ ...f, accommodation: false }));
    else if (roomAllowed && !roomTouched && !form.accommodation) setForm((f) => ({ ...f, accommodation: true }));
  }, [roomAllowed, roomTouched]);

  // Koncertnél a legközelebbi főpróba ajánlása.
  useEffect(() => {
    if (!form || form.type !== 'koncert' || !form.date || form.choirs.length === 0 || drTouched) return;
    api('/admin/events/suggest-dress-rehearsal', { method: 'POST', body: { ...form, id } })
      .then((r) => setForm((f) => ({ ...f, dressRehearsalId: r.id || '' })))
      .catch(() => {});
  }, [form?.type, form?.date, form?.startTime, form?.choirs?.join(), drTouched, id]);

  if (!form) return <><TopBar title="Esemény szerkesztése" back /><div className="page">{error ? <div className="notice err">{error}</div> : <Spinner />}</div></>;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toggleChoir = (c) => setForm((f) => ({ ...f, choirs: f.choirs.includes(c) ? f.choirs.filter((x) => x !== c) : [...f.choirs, c] }));
  const dressRehearsals = events.filter((e) => e.type === 'foproba' && e.status !== 'cancelled' && String(e.id) !== String(id));
  const isPublished = original?.status === 'published';
  // A határidő legkésőbb az esemény kezdete lehet (kezdési idő nélkül: az esemény napjának vége).
  const deadlineTooLate = Boolean(form.date && form.deadlineDate)
    && `${form.deadlineDate}T${form.deadlineTime || '23:59'}` > `${form.date}T${form.startTime || '23:59'}`;
  const importantChanged = original && ['date', 'startTime', 'endTime', 'country', 'city', 'address', 'venue'].some((k) => original[k] !== form[k]);
  // A kiválasztott kórus(ok) aktív tagjai – közülük lehet meghívottakat kijelölni.
  const choirMembers = members.filter((m) => m.choirs.some((c) => form.choirs.includes(c)));
  const invitedNow = form.inviteMode === 'all' ? choirMembers.map((m) => m.id) : form.invitees.filter((mid) => choirMembers.some((m) => m.id === mid));
  // Kisegítő művészek: csak az egyenként kijelöltek kapnak meghívást.
  const guestMembers = members.filter((m) => m.isGuest);
  const guestsNow = form.guests.filter((mid) => guestMembers.some((m) => m.id === mid));
  const removedNames = isPublished ? members.filter((m) => invitedBefore.includes(m.id) && !invitedNow.includes(m.id) && !guestsNow.includes(m.id)).map((m) => m.name) : [];
  const copyCandidates = events.filter((e) => String(e.id) !== String(id) && e.choirs.some((c) => form.choirs.includes(c)));

  const copyInvitees = async (eventId) => {
    setCopyFrom(eventId);
    if (!eventId) return;
    try {
      const { rows } = await api(`/admin/events/${eventId}`);
      const ids = rows.map((r) => r.memberId).filter((mid) => choirMembers.some((m) => m.id === mid));
      const guestIds = rows.map((r) => r.memberId).filter((mid) => guestMembers.some((m) => m.id === mid));
      setForm((f) => ({ ...f, inviteMode: 'selected', invitees: ids, guests: guestIds }));
      toast(`${ids.length + guestIds.length} meghívott átmásolva.`);
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  // A plakát/kép mentése az esemény mentése után (új eseménynél csak ekkor van azonosító).
  const saveImage = async (eventId) => {
    try {
      if (image.file) {
        const fd = new FormData();
        fd.append('file', image.file);
        await api(`/admin/events/${eventId}/image`, { method: 'PUT', form: fd });
      } else if (image.remove && original?.imageUpdatedAt) {
        await api(`/admin/events/${eventId}/image`, { method: 'DELETE' });
      }
    } catch (err) {
      toast(`Az esemény elmentve, de a képet nem sikerült menteni: ${err.message}`, 'err');
    }
  };

  const save = async (publish) => {
    if (deadlineTooLate) {
      setError('A visszajelzési határidő nem lehet az esemény kezdete után.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = { ...form, dressRehearsalId: form.dressRehearsalId || null, invitees: form.inviteMode === 'selected' ? invitedNow : [], guests: guestsNow };
      if (removedNames.length && !confirm(`${removedNames.length} tag kikerül a meghívottak közül, és ezt az üzenetet kapja:\n\n„${UNINVITED_MESSAGE}”\n\nFolytatod?`)) {
        setBusy(false);
        return;
      }
      if (isNew) {
        const res = await api('/admin/events', { method: 'POST', body: { ...body, publish } });
        await saveImage(res.event.id);
        toast(publish ? 'Esemény közzétéve, az értesítések kimentek.' : 'Esemény elmentve piszkozatként.');
        navigate(`/admin/esemeny/${res.event.id}`);
      } else {
        const res = await api(`/admin/events/${id}`, { method: 'PUT', body: { ...body, notifyChange, notifyScores } });
        await saveImage(id);
        const parts = ['Mentve.'];
        if (res.notified) parts.push(`${res.notified} tag kapott értesítést a változásról.`);
        if (res.uninvited) parts.push(`${res.uninvited} tag kikerült a meghívottak közül (üzenetet kaptak).`);
        if (res.announced) parts.push(`${res.announced} új meghívott kapott értesítést.`);
        if (res.scoresNotified) parts.push(`${res.scoresNotified} tag kapott értesítést a kottákról.`);
        toast(parts.join(' '));
        navigate(`/admin/esemeny/${id}`);
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar title={isNew ? 'Új esemény' : 'Esemény szerkesztése'} back />
      <div className="page">
        <form className="card" onSubmit={(e) => { e.preventDefault(); save(false); }}>
          <label className="field"><span>Esemény neve *</span><input type="text" required value={form.name} onChange={set('name')} placeholder="pl. Adventi koncert" /></label>
          <div className="grid2">
            <label className="field"><span>Típus *</span>
              <select value={form.type} onChange={set('type')}>
                {Object.entries(EVENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field"><span>Dátum *</span><input type="date" required value={form.date} onChange={set('date')} /></label>
          </div>
          <label className="field"><span>Utolsó nap (csak több napos eseménynél)</span><input type="date" min={form.date || undefined} value={form.endDate} onChange={set('endDate')} /></label>
          <div className="grid2">
            <label className="field"><span>Kezdés</span><input type="time" value={form.startTime} onChange={set('startTime')} /></label>
            <label className="field"><span>Befejezés</span><input type="time" value={form.endTime} onChange={set('endTime')} /></label>
          </div>
          {isMultiDay(form) && <p className="hint" style={{ marginTop: -6 }}>Több napos eseménynél ide a kezdés és a befejezés időpontját írd (pl. 10:00 és 17:00) – az esemény hosszát az „Utolsó nap” adja meg.</p>}

          <div className="field">
            <span className="hint" style={{ fontWeight: 600 }}>Melyik énekkar? *</span>
            {Object.entries(CHOIRS).map(([k, v]) => (
              <label key={k} className="check"><input type="checkbox" checked={form.choirs.includes(k)} onChange={() => toggleChoir(k)} />{v}</label>
            ))}
          </div>
          <label className="check" style={{ marginTop: 4, paddingTop: 12, borderTop: '1px solid var(--border)' }}><input type="checkbox" checked={form.isTour} onChange={set('isTour')} />Koncertturné része</label>

          <h3 style={{ marginTop: 8 }}>Meghívottak</h3>
          <label className="check"><input type="radio" name="inviteMode" checked={form.inviteMode === 'all'} onChange={() => setForm((f) => ({ ...f, inviteMode: 'all' }))} />A kiválasztott kórus(ok) minden tagja ({choirMembers.length} fő)</label>
          <label className="check"><input type="radio" name="inviteMode" checked={form.inviteMode === 'selected'} onChange={() => setForm((f) => ({ ...f, inviteMode: 'selected' }))} />Csak a kijelölt tagok</label>
          {form.inviteMode === 'selected' && (
            <div className="field">
              <p className="hint">Az eseményt a kórus minden tagja látja, de értesítést és emlékeztetőt csak a kijelöltek kapnak, és csak ők jelezhetnek vissza.</p>
              {copyCandidates.length > 0 && (
                <label className="field"><span>Meghívottak átmásolása másik eseményről</span>
                  <select value={copyFrom} onChange={(e) => copyInvitees(e.target.value)}>
                    <option value="">– válassz eseményt –</option>
                    {copyCandidates.map((e) => <option key={e.id} value={e.id}>{e.name} – {formatDate(e.date, { weekday: undefined })}</option>)}
                  </select>
                </label>
              )}
              {geo?.located && <p className="hint">A szólamokon belül elöl azok, akik a helyszínhez legközelebb laknak (légvonalban).{geo.withoutLocation > 0 && ` ${geo.withoutLocation} tagnál nincs megadva lakóhely – ők a szólam végén vannak.`}</p>}
              {geo && !geo.located && (form.address || form.city) && <p className="hint">A helyszínt nem találtuk a térképen, ezért név szerint rendezünk. Ellenőrizd a címet és a várost!</p>}
              {!form.address && !form.city && <p className="hint">Add meg a helyszín címét vagy városát, és a közel lakók kerülnek előre.</p>}
              <InvitePicker members={choirMembers} value={invitedNow} distances={geo?.located ? geo.distances : null} onChange={(ids) => setForm((f) => ({ ...f, invitees: ids }))} />
            </div>
          )}

          <h3 style={{ marginTop: 8 }}>🎻 {GUESTS_LABEL}</h3>
          {guestMembers.length === 0 ? (
            <p className="hint">Még nincs kisegítő művész felvéve. A Tagok oldalon a tagnál jelöld be: „Kisegítő művész (külsős)”.</p>
          ) : (
            <div className="field">
              <p className="hint">Külsős kisegítők, akiket egyenként hívsz meg erre az eseményre. Csak a kijelöltek látják az eseményt, kapnak értesítést és emlékeztetőt, és menthetik a naptárukba.</p>
              <InvitePicker members={guestMembers} value={guestsNow} distances={geo?.located ? geo.distances : null} onChange={(ids) => setForm((f) => ({ ...f, guests: ids }))} />
            </div>
          )}
          {removedNames.length > 0 && (
            <div className="notice warn">
              <b>{removedNames.length} tag kikerül a meghívottak közül:</b> {removedNames.join(', ')}. Mentéskor ezt az üzenetet kapják: „{UNINVITED_MESSAGE}”, és a visszajelzésük törlődik.
            </div>
          )}

          <h3 style={{ marginTop: 8 }}>Helyszín</h3>
          <label className="field"><span>Épület neve</span><input type="text" value={form.venue} onChange={set('venue')} placeholder="pl. Művelődési Központ, nagyterem" /></label>
          <label className="field"><span>Cím</span><input type="text" value={form.address} onChange={set('address')} placeholder="utca, házszám" /></label>
          <div className="grid2">
            <label className="field"><span>Város</span><input type="text" value={form.city} onChange={set('city')} /></label>
            <label className="field"><span>Ország</span><input type="text" value={form.country} onChange={set('country')} /></label>
          </div>
          {roomAllowed ? (
            <label className="check">
              <input type="checkbox" checked={form.accommodation} onChange={(e) => { setRoomTouched(true); set('accommodation')(e); }} />
              🛏️ A tagok kérhetnek szállást („Kérek szállást” pipa a visszajelzésnél)
            </label>
          ) : (
            isMultiDay(form) && <p className="hint">Szálláskérés csak {HOME_CITY}n kívüli helyszínnél lehetséges – add meg a várost.</p>
          )}

          <h3 style={{ marginTop: 8 }}>Visszajelzés</h3>
          <div className="grid2">
            <label className="field"><span>Határidő (nap) *</span><input type="date" required max={form.date || undefined} value={form.deadlineDate} onChange={(e) => { setDeadlineTouched(true); set('deadlineDate')(e); }} /></label>
            <label className="field"><span>Határidő (óra)</span><input type="time" value={form.deadlineTime} onChange={set('deadlineTime')} /></label>
          </div>
          {deadlineTooLate && <div className="notice err">A határidő nem lehet az esemény kezdete után. Adj meg korábbi határidőt.</div>}
          {form.deadlineDate && form.deadlineDate < todayIso() && !isPublished && <div className="notice warn">A határidő már elmúlt – ilyen eseményt nem lehet közzétenni. Adj meg későbbi dátumot.</div>}

          {form.type === 'koncert' && (
            <label className="field"><span>Kapcsolódó főpróba</span>
              <select value={form.dressRehearsalId} onChange={(e) => { setDrTouched(true); set('dressRehearsalId')(e); }}>
                <option value="">– nincs (bárki jelölhet) –</option>
                {dressRehearsals.map((e) => <option key={e.id} value={e.id}>{e.name} – {formatDate(e.date, { weekday: undefined })}</option>)}
              </select>
              <span className="hint">A koncertre csak az jelölhet részvételt, aki erre a főpróbára is jelölt (ha a főpróbára meg volt hívva).</span>
            </label>
          )}

          <label className="field"><span>🎼 Kották linkje (a tanult művek kottái)</span>
            <input type="text" inputMode="url" autoCapitalize="off" value={form.scoresUrl} onChange={set('scoresUrl')} placeholder="pl. https://drive.google.com/drive/folders/…" />
            <span className="hint">Nem kötelező. Pl. egy Google Drive vagy Dropbox mappa linkje – a tagok az eseménynél egy gombbal megnyithatják. Ellenőrizd, hogy a link megosztása „bárki, akinél a link van” legyen!</span>
          </label>
          <label className="field"><span>Megjegyzés (a tagok is látják)</span><textarea value={form.notes} onChange={set('notes')} placeholder="pl. fellépő ruha, gyülekező időpontja" /></label>

          <PublicInfoFields
            form={form}
            set={set}
            image={image}
            onImage={setImage}
            existingImageUrl={!isNew && original?.imageUpdatedAt ? `/api/admin/events/${id}/image?v=${encodeURIComponent(original.imageUpdatedAt)}` : null}
          />

          {!isNew && isPublished && (original.endDate || original.date) >= todayIso() && form.scoresUrl.trim() && form.scoresUrl.trim() !== (original.scoresUrl || '') && (
            <label className="check"><input type="checkbox" checked={notifyScores} onChange={(e) => setNotifyScores(e.target.checked)} />🎼 Értesítés küldése a meghívottaknak a kották linkjéről</label>
          )}
          {!isNew && isPublished && importantChanged && (
            <label className="check"><input type="checkbox" checked={notifyChange} onChange={(e) => setNotifyChange(e.target.checked)} />Értesítés küldése a tagoknak a változásról</label>
          )}

          {error && <div className="notice err">{error}</div>}
          <div className="btnrow">
            {isNew ? (
              <>
                <button type="button" className="btn primary" disabled={busy} onClick={() => save(true)}>📣 Mentés és közzététel</button>
                <button type="submit" className="btn" disabled={busy}>Mentés piszkozatként</button>
              </>
            ) : (
              <button type="submit" className="btn primary" disabled={busy}>Mentés</button>
            )}
          </div>
          {isNew && <p className="hint">Közzétételkor a meghívottak azonnal értesítést kapnak (app + e-mail).</p>}
        </form>
      </div>
    </>
  );
}
