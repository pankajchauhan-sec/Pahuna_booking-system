/**
 * The ID step of check-in (design D5). Aadhaar: scan the Secure QR (a USB scanner types it into the box; phones can
 * use the camera), or type the 12 digits. Either way only "XXXX XXXX 1234" leaves this screen. Passport: scan or type
 * the two MRZ lines, and every check digit is verified; the number goes to the server for encrypted storage (Form C).
 * Licence / voter ID: the number (last 4 kept) and, if the hotel wants, a photo of the card.
 * No photos of Aadhaar cards: hotels shouldn't keep copies of them.
 */
import { checkAadhaar, checkDate, otherQrKind, checkPassportNo, COUNTRIES, countryName, isValidAadhaar, maskIdNumber, parsePassportMrz, PASSPORT_NO_RE, type Check, type IdType } from '@pahuna/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { Camera, type Photo } from '../ui/Camera';
import { Icon } from '../ui/Icon';
import type { Form } from '../ui/form';
import { Button, errText, Field, Input, Note, Seg } from '../ui/kit';

const ID_TYPES: IdType[] = ['aadhaar', 'passport', 'driving_licence', 'voter_id'];

export interface IdValue {
  type: IdType;
  /** '' until the ID is complete and valid. */
  masked: string;
  qrToken?: string;
  qrSignature?: 'valid' | 'not_checked';
  /** Read from the old XML QR (cards printed before about 2019): it has no UIDAI signature at all. */
  qrOld?: boolean;
  passport?: { number: string; country: string; expires: string; mrz?: string };
  photos: { side: 'front' | 'back'; photo: Photo }[];
}
export const emptyId = (type: IdType = 'aadhaar'): IdValue => ({ type, masked: '', photos: [] });

/** What a scan tells us about the guest, to fill the rest of the form. */
export interface IdFill { name?: string; gender?: 'M' | 'F' | 'T' | null; birthYear?: number | null; birthDate?: string; careOf?: string; address?: string; city?: string; nationality?: string }

interface QrResult { masked: string; name: string; gender: 'M' | 'F' | 'T' | null; birthYear: number | null; careOf: string; address: string; city: string; signature: 'valid' | 'not_checked'; token: string; kind?: 'secure' | 'old' }
const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());

export function CountrySelect({ id, value, onChange, lang, describedBy }: { id: string; value: string; onChange: (v: string) => void; lang: 'en' | 'hi'; describedBy?: string }) {
  const known = Object.keys(COUNTRIES);
  return (
    <select id={id} aria-describedby={describedBy} value={value} onChange={e => onChange(e.target.value)} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3">
      {!known.includes(value) && value && <option value={value}>{value}</option>}
      {known.map(c => <option key={c} value={c}>{countryName(c, lang)}</option>)}
    </select>
  );
}

const OTHER_ID_RE = /^[A-Z0-9]{5,20}$/;
/** Licence / voter ID as typed: 5 to 20 letters and digits (spaces and dashes ignored). */
const checkOtherId = (s: string): Check => (!s.trim() ? { ok: false, code: 'required' } : OTHER_ID_RE.test(s.replace(/[\s-]/g, '')) ? { ok: true, value: s } : { ok: false, code: 'text_short', params: { min: 5 } });

/**
 * `photos`: false where photos can't be uploaded with the ID (others in the room, D-60).
 * `form` (S14): the screen's checked form, so a missing or wrong ID number is shown inline and gets the focus on submit.
 */
export function IdCapture({ value, onChange, onFill, today, photos = true, form }: { value: IdValue; onChange: (v: IdValue) => void; onFill: (f: IdFill) => void; today: string; photos?: boolean; form?: Form }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const [raw, setRaw] = useState(''), [bad, setBad] = useState(false);
  const [scanning, setScanning] = useState(false), [scanErr, setScanErr] = useState('');
  const [camera, setCamera] = useState<null | 'qr' | 'front' | 'back'>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Passport drafts
  const [mrz, setMrz] = useState(''), [pNo, setPNo] = useState(''), [pCountry, setPCountry] = useState(''), [pExpires, setPExpires] = useState('');
  const parsed = useMemo(() => (mrz.trim() ? parsePassportMrz(mrz, today) : null), [mrz, today]);

  const setType = (type: IdType) => { setRaw(''); setBad(false); setScanErr(''); setMrz(''); setPNo(''); setPCountry(''); setPExpires(''); onChange(emptyId(type)); };

  // ---- Aadhaar: typed digits, or a QR: the Secure QR's long number, or the old QR's XML text
  const isQrText = (s: string) => s.includes('<') || s.replace(/\D/g, '').length > 12;
  const scan = async (text: string) => {
    setScanning(true); setScanErr('');
    try {
      const data = text.includes('<') ? text.trim() : text.replace(/\D/g, '');
      const r = await api<QrResult>('/guests/aadhaar-qr', { method: 'POST', body: { data } });
      onChange({ ...emptyId('aadhaar'), masked: r.masked, qrToken: r.token, qrSignature: r.signature, ...(r.kind === 'old' ? { qrOld: true } : {}) });
      onFill({ name: r.name, gender: r.gender, birthYear: r.birthYear, careOf: r.careOf, address: r.address, city: r.city });
    } catch (e) {
      // A QR that isn't Aadhaar: say what it was (a print shop's web link, a UPI code…), so the desk knows to type the number.
      setScanErr(e instanceof ApiError && e.code === 'not_secure_qr' ? t(`checkin.qrOther.${otherQrKind(text)}`) : errText(e));
    } finally { setScanning(false); setRaw(''); }
  };
  const onAadhaar = (v: string) => {
    if (value.masked) onChange(emptyId('aadhaar'));
    clearTimeout(timer.current);
    if (v.includes('<')) { setRaw(v); setBad(false); timer.current = setTimeout(() => void scan(v), 450); return; } // a scanner is typing the old QR
    const d = v.replace(/\D/g, '');
    if (d.length > 12) { setRaw(d); setBad(false); timer.current = setTimeout(() => void scan(d), 450); return; } // a scanner is typing the QR
    setRaw(d.replace(/(\d{4})(?=\d)/g, '$1 '));
    if (d.length === 12) {
      if (isValidAadhaar(d)) { onChange({ ...emptyId('aadhaar'), masked: maskIdNumber('aadhaar', d) }); setRaw(''); setBad(false); } else setBad(true);
    } else setBad(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  // ---- Passport: the MRZ fills everything and is checked digit by digit
  useEffect(() => {
    if (!parsed?.valid) return;
    setPNo(parsed.number); setPCountry(parsed.country); setPExpires(parsed.expiry);
    onFill({ name: titleCase(`${parsed.givenNames} ${parsed.surname}`.trim()), gender: parsed.sex === 'X' ? null : parsed.sex, nationality: parsed.nationality, birthDate: parsed.birthDate });
  }, [parsed]);
  useEffect(() => {
    if (value.type !== 'passport') return;
    const ok = PASSPORT_NO_RE.test(pNo) && !!pCountry && /^\d{4}-\d{2}-\d{2}$/.test(pExpires);
    const masked = ok ? maskIdNumber('passport', pNo) : '';
    if (masked !== value.masked || value.passport?.number !== pNo || value.passport?.expires !== pExpires || value.passport?.country !== pCountry)
      onChange({ ...value, masked, passport: ok ? { number: pNo, country: pCountry, expires: pExpires, ...(parsed?.valid ? { mrz } : {}) } : undefined });
  }, [pNo, pCountry, pExpires, parsed, value.type]);

  // ---- Licence / voter ID
  const onOther = (v: string) => {
    const s = v.toUpperCase().slice(0, 20); setRaw(s);
    const ok = /^[A-Z0-9]{5,20}$/.test(s.replace(/[\s-]/g, ''));
    onChange({ ...value, masked: ok ? maskIdNumber(value.type, s) : '' });
  };

  const addPhoto = (side: 'front' | 'back', photo: Photo) => {
    onChange({ ...value, photos: [...value.photos.filter(p => p.side !== side), { side, photo }] }); setCamera(null);
  };
  const expired = value.type === 'passport' && pExpires && pExpires < today;
  /** Records a check with the screen's form (when there is one) and gives the message to show plus the input's props. */
  // Only the fields on screen for this ID type are checked (a hidden field must never block the form).
  const chk = (name: string, c: Check<unknown>, on: boolean) => (form && on ? { err: form.error(name, c), bind: form.bind(name) } : { err: null, bind: {} });
  // A scanned QR is long: show its start only.
  const shownAadhaar = value.masked || (raw.length > 14 ? `${raw.slice(0, 18)}…` : raw);
  const isA = value.type === 'aadhaar', isP = value.type === 'passport', isO = !isA && !isP;
  const aad = chk('idProof.masked', value.masked ? { ok: true, value: value.masked } : isQrText(raw) ? { ok: true, value: '' } : checkAadhaar(raw), isA);
  const pno = chk('idProof.passport.number', checkPassportNo(pNo), isP), pexp = chk('idProof.passport.expires', checkDate(pExpires), isP);
  const other = chk('idProof.number', value.masked ? { ok: true, value: value.masked } : checkOtherId(raw), isO);

  return (
    <div>
      <Seg label={t('checkin.idProof')} value={value.type} onChange={setType} options={ID_TYPES.map(v => ({ v, label: t(`id.${v}`) }))} />

      {value.type === 'aadhaar' && (
        <div className="mt-3 flex flex-wrap items-start gap-3">
          <div className="w-full max-w-sm">
            <Field label={t('checkin.aadhaarScan')} error={bad ? t('checkin.aadhaarBad') : scanErr || aad.err}
              hint={value.masked ? <Verified v={value} /> : scanning ? t('checkin.qrReading') : t('checkin.aadhaarScanHint')}>
              {(id, d) => <Input {...aad.bind} id={id} aria-describedby={d} maxLength={value.masked ? undefined : 2000} value={shownAadhaar}
                onChange={e => { const v = e.target.value; onAadhaar(raw.length > 14 && v.startsWith(shownAadhaar) ? raw + v.slice(shownAadhaar.length) : v); }}
                onPaste={e => { const txt = e.clipboardData.getData('text'); if (isQrText(txt)) { e.preventDefault(); clearTimeout(timer.current); void scan(txt); } }}
                onKeyDown={e => { if (e.key === 'Enter' && isQrText(raw)) { e.preventDefault(); e.stopPropagation(); clearTimeout(timer.current); void scan(raw); } }}
                onFocus={() => { if (value.masked) { onChange(emptyId('aadhaar')); setRaw(''); } }}
                inputMode="numeric" autoComplete="off" invalid={bad || !!scanErr || !!aad.err} className={`num text-lg tracking-wider ${value.masked ? 'border-vac' : ''}`} placeholder="0000 0000 0000" />}
            </Field>
          </div>
          <Button icon="qr" className="mt-7" onClick={() => setCamera('qr')}>{t('checkin.scanCamera')}</Button>
        </div>
      )}

      {value.type === 'passport' && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label={t('checkin.mrz')} error={parsed && !parsed.valid ? t('checkin.mrzBad') : null}
              hint={parsed?.valid ? <span className="flex items-center gap-1.5 font-semibold text-vac"><Icon name="check" size={15} />{t('checkin.mrzOk')}</span> : t('checkin.mrzHint')}>
              {(id, d) => <textarea id={id} aria-describedby={d} value={mrz} rows={2} spellCheck={false} autoComplete="off"
                onChange={e => setMrz(e.target.value.toUpperCase())} onKeyDown={e => { if (e.key === 'Enter') e.stopPropagation(); }}
                className={`num w-full resize-none rounded-lg border bg-surface px-3 py-2 font-mono text-[13px] uppercase tracking-wider outline-none focus:border-brand ${parsed?.valid ? 'border-vac' : parsed ? 'border-red' : 'border-line'}`}
                placeholder="P<GBRSMITH<<JANE<<<<<<<<<<<<<<<<<<<<<<<<<<<&#10;1234567897GBR8501019F3001019<<<<<<<<<<<<<<<8" />}
            </Field>
          </div>
          <Field label={t('checkin.passportNo')} error={pno.err}>{(id, d) => <Input {...pno.bind} id={id} aria-describedby={d} maxLength={12} autoCapitalize="characters" spellCheck={false} value={pNo} onChange={e => setPNo(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))} autoComplete="off" className="num tracking-wider" />}</Field>
          <Field label={t('checkin.passportCountry')}>{(id, d) => <CountrySelect id={id} describedBy={d} value={pCountry} onChange={setPCountry} lang={lang} />}</Field>
          <Field label={t('checkin.passportExpires')} error={expired ? t('checkin.passportExpired') : pexp.err}>{(id, d) => <Input {...pexp.bind} id={id} aria-describedby={d} type="date" min={today} max="2199-12-31" value={pExpires} onChange={e => setPExpires(e.target.value)} />}</Field>
        </div>
      )}

      {(value.type === 'driving_licence' || value.type === 'voter_id') && (
        <div className="mt-3 max-w-sm">
          <Field label={t('checkin.idNumber')} hint={t('checkin.idHint')} error={other.err}>{(id, d) => <Input {...other.bind} id={id} aria-describedby={d} value={raw} onChange={e => onOther(e.target.value)} maxLength={20} autoCapitalize="characters" spellCheck={false} autoComplete="off" className="num text-lg tracking-wider" />}</Field>
        </div>
      )}

      {value.type !== 'aadhaar' && photos && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(['front', 'back'] as const).map(side => {
            const p = value.photos.find(x => x.side === side);
            return p ? (
              <span key={side} className="flex items-center gap-2 rounded-lg border border-line bg-surface-2 p-1.5 pr-2 text-sm">
                <img src={p.photo.url} alt={t(`checkin.photo.${side}`)} className="h-12 w-16 rounded object-cover" />{t(`checkin.photo.${side}`)}
                <button type="button" className="grid size-8 place-items-center rounded hover:bg-surface" aria-label={t('checkin.photo.remove')}
                  onClick={() => onChange({ ...value, photos: value.photos.filter(x => x.side !== side) })}><Icon name="x" size={15} /></button>
              </span>
            ) : <Button key={side} icon="idcard" className="!min-h-10" onClick={() => setCamera(side)}>{t(`checkin.photo.take_${side}`)}</Button>;
          })}
          <span className="text-xs text-muted">{t('checkin.photo.optional')}</span>
        </div>
      )}

      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted"><Icon name="lock" size={14} />{t(value.type === 'passport' ? 'checkin.passportStored' : 'checkin.neverStored')}</p>
      {value.type === 'aadhaar' && value.qrSignature === 'not_checked' && <div className="mt-2"><Note tone="warn">{t(value.qrOld ? 'checkin.qrOld' : 'checkin.qrNotChecked')}</Note></div>}

      {camera === 'qr' && <Camera mode="qr" title={t('checkin.scanCamera')} onClose={() => setCamera(null)} onQr={text => { setCamera(null); void scan(text); }} />}
      {(camera === 'front' || camera === 'back') && <Camera mode="photo" title={t(`checkin.photo.take_${camera}`)} onClose={() => setCamera(null)} onPhoto={p => addPhoto(camera, p)} />}
    </div>
  );
}

function Verified({ v }: { v: IdValue }) {
  const { t } = useTranslation();
  if (!v.qrToken) return <span className="flex items-center gap-1.5 font-semibold text-vac"><Icon name="check" size={15} />{t('checkin.aadhaarOk')}</span>;
  return <span className={`flex items-center gap-1.5 font-semibold ${v.qrSignature === 'valid' ? 'text-vac' : 'text-due'}`}><Icon name={v.qrSignature === 'valid' ? 'shield' : 'alert'} size={15} />
    {t(v.qrSignature === 'valid' ? 'checkin.qrVerified' : v.qrOld ? 'checkin.qrReadOld' : 'checkin.qrRead')}</span>;
}
