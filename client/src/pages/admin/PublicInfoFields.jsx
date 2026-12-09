import { useEffect, useRef, useState } from 'react';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 2000;

// A telefonnal készült nagy fotókat feltöltés előtt lekicsinyítjük (max. 2000 px, JPG), hogy biztosan beférjenek az 5 MB-ba.
export async function prepareImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Csak JPG, PNG vagy WebP képet lehet feltölteni.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    if (file.size <= MAX_BYTES) return file;
    throw new Error('A képet nem sikerült beolvasni, és nagyobb 5 MB-nál.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return file;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob || blob.size > MAX_BYTES) throw new Error('A kép túl nagy (legfeljebb 5 MB lehet).');
  return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'kep'}.jpg`, { type: 'image/jpeg' });
}

// A honlapra kerülő nyilvános adatok az eseményűrlapon.
// image: { file: File|null, remove: boolean } – a kiválasztott új kép vagy a meglévő törlése (mentéskor hajtjuk végre).
export default function PublicInfoFields({ form, set, existingImageUrl, image, onImage }) {
  const inputRef = useRef(null);
  const [preview, setPreview] = useState(null);
  const [imgError, setImgError] = useState('');
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!image.file) {
      setPreview(null);
      return undefined;
    }
    const url = URL.createObjectURL(image.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image.file]);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImgError('');
    setWorking(true);
    try {
      onImage({ file: await prepareImage(file), remove: false });
    } catch (err) {
      setImgError(err.message);
    } finally {
      setWorking(false);
    }
  };

  const shown = preview || (!image.remove && existingImageUrl) || null;

  return (
    <>
      <h3 style={{ marginTop: 8 }}>🌐 Honlap (cantemus.org.hu)</h3>
      <label className="check"><input type="checkbox" checked={form.isPublic} onChange={set('isPublic')} />Nyilvános esemény – a honlapon is megjelenik</label>
      {form.isPublic && (
        <div className="public-fields">
          <p className="hint" style={{ marginTop: -4 }}>
            A honlapra csak az esemény neve, időpontja, helyszíne és az itt megadott adatok kerülnek ki – a megjegyzés, a kották, a meghívottak és a visszajelzések nem. Piszkozat és lemondott esemény nem jelenik meg.
          </p>
          <label className="field"><span>Leírás a közönségnek</span>
            <textarea rows={5} maxLength={5000} value={form.publicDescription} onChange={set('publicDescription')} placeholder="pl. műsor, közreműködők, rövid ajánló" />
          </label>
          <label className="field"><span>🎟️ Jegyvásárlás linkje</span>
            <input type="text" inputMode="url" autoCapitalize="off" value={form.ticketUrl} onChange={set('ticketUrl')} placeholder="pl. https://…" />
            <span className="hint">Nem kötelező. Ha a koncert ingyenes, hagyd üresen, és írd bele a leírásba.</span>
          </label>
          <div className="field">
            <span className="field-label">🖼️ Plakát / kép</span>
            {shown && <img className="public-image" src={shown} alt="A honlapon megjelenő kép" />}
            <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} onChange={pick} />
            <div className="btnrow" style={{ marginTop: 6 }}>
              <button type="button" className="btn small" disabled={working} onClick={() => inputRef.current?.click()}>
                {working ? 'Feldolgozás…' : shown ? 'Kép cseréje' : 'Kép kiválasztása'}
              </button>
              {shown && <button type="button" className="btn small danger" onClick={() => onImage({ file: null, remove: true })}>Kép törlése</button>}
            </div>
            {imgError && <div className="notice err">{imgError}</div>}
            <span className="hint">JPG, PNG vagy WebP. A nagy fotókat az app automatikusan lekicsinyíti. A változás mentéskor lép életbe.</span>
          </div>
        </div>
      )}
    </>
  );
}
