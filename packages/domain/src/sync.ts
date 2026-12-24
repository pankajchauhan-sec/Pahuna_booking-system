/**
 * Offline sync (S4): what the hotel's PC sends to the cloud, and the owner's day at a glance, worked out from those
 * rows. The same summary works on live tables (cloud hotels, the PC itself) and on the cloud's copy of an offline hotel.
 */
import type { LocalDate } from './gst.js';
import { addDays } from './stay.js';

/**
 * Tables the PC sends, and the columns that never leave it. Guest secrets (encrypted passport numbers, Form C
 * details, ID photos), staff, passwords and sessions stay on the PC.
 */
export const REPLICATED: Record<string, readonly string[]> = {
  property_setting: [], room_type: [], room: [], guest: [], booking: [], stay: [], folio: [], folio_line: [],
  document: [], document_line: [], room_status_event: [], consent: [],
  id_document: ['number_enc', 'number_bidx', 'key_id'],
  form_c: ['details_enc', 'key_id'],
  outlet: [], station: [], menu_category: [], menu_item: [], dining_table: [], pos_order: [], kot: [], pos_line: [], pos_payment: [],
  approval: [], shift: [], company: [], ledger_entry: [], day_kpi: [],
  stay_guest: [], pos_refund: [],
  pos_due: [], pos_due_payment: [], room_move: [], folio_line_bill: [],
};
/** One row as it is now: table, key, the change it came from, and the row (minus the columns above). */
export interface SyncRow { t: string; k: string; c: number; d: Record<string, unknown> }
export interface SyncMeta {
  appVersion: string; backupAt: string | null; backupCopyAt: string | null;
  /** S10 (D-38): SHA-256 of the signed manifest of the installed build (null when unpackaged). */
  manifestHash?: string | null;
}
export interface SyncBatch { v: 1; propertyId: string; fingerprint: string; from: number; to: number; rows: SyncRow[]; meta: SyncMeta; sentAt: string }
/** Keeps each request well under the API's 1 MB body limit (counted in bytes: Hindi text takes 3 bytes a letter). */
export const SYNC_BATCH_BYTES = 600_000;

/**
 * 1.4.2: the PC's note after each sync attempt (POST /sync/health, signed like the sync), so Cynatech sees why a PC
 * isn't syncing. `lastError` is a short code: net:<code> (could not connect), timeout, http_<status>, or the cloud's code.
 */
export interface SyncHealth {
  triedAt: string | null; pushedAt: string | null; lastError: string | null; waiting: number; appVersion: string;
  /** When the PC last queued all its data again because Cynatech asked (null: never). */
  resentAt: string | null;
}
export interface SyncHealthRequest extends SyncHealth { v: 1; propertyId: string; fingerprint: string; at: string }
/** 1.4.2: the offline PC's own sync status, for Admin → Business details ("Cloud copy") and its Sync now button. */
export interface PcSyncStatus {
  /** When the cloud last took this PC's changes. */
  lastSynced: string | null;
  /** The last attempt, successful or not. */
  triedAt: string | null;
  /** Short code of the last attempt's problem (see syncProblem), null when it worked. */
  problem: string | null;
  /** Changes on this PC the cloud doesn't have yet. */
  waiting: number;
  running: boolean;
}

/**
 * A sync problem code in plain words, for the PC's owner and for Cynatech's console. Unknown codes fall back to
 * "the cloud said no", with the code shown next to it.
 */
export function syncProblem(code: string | null | undefined): { en: string; hi: string; kind: 'network' | 'blocked' | 'cloud' | 'pc' } | null {
  if (!code) return null;
  const net = code.startsWith('net:') ? code.slice(4) : code === 'offline' ? 'offline' : null;
  if (net === 'ENOTFOUND' || net === 'EAI_AGAIN' || net === 'offline' || net === 'ENETUNREACH')
    return { kind: 'network', en: 'No internet on this computer (it couldn’t find api.cynatech.in).', hi: 'इस कंप्यूटर पर इंटरनेट नहीं है (api.cynatech.in नहीं मिला)।' };
  if (net && /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(net))
    return { kind: 'blocked', en: 'An antivirus or the office network is checking secure connections, so Pahuna can’t trust Cynatech’s certificate. Allow pahuna.exe in the antivirus (web protection / HTTPS scanning), or try a phone hotspot.', hi: 'एंटीवायरस या ऑफ़िस नेटवर्क सुरक्षित कनेक्शन जाँच रहा है, इसलिए Pahuna को Cynatech का सर्टिफ़िकेट भरोसेमंद नहीं लगता। एंटीवायरस में pahuna.exe को अनुमति दें (वेब सुरक्षा / HTTPS स्कैनिंग), या फ़ोन हॉटस्पॉट से देखें।' };
  if (net === 'ECONNREFUSED' || net === 'ECONNRESET' || net === 'EPIPE' || net === 'UND_ERR_SOCKET' || net === 'EACCES' || net === 'EPERM')
    return { kind: 'blocked', en: 'The connection was cut off: a firewall, antivirus or proxy may be blocking pahuna.exe. Allow it, or try a phone hotspot.', hi: 'कनेक्शन बीच में कट गया: फ़ायरवॉल, एंटीवायरस या प्रॉक्सी pahuna.exe को रोक रहा हो सकता है। उसे अनुमति दें, या फ़ोन हॉटस्पॉट से देखें।' };
  if (code === 'timeout' || net === 'ETIMEDOUT' || net === 'UND_ERR_CONNECT_TIMEOUT')
    return { kind: 'network', en: 'The internet is too slow right now; Pahuna will try again in 2 minutes.', hi: 'इंटरनेट अभी बहुत धीमा है; Pahuna 2 मिनट में फिर कोशिश करेगा।' };
  if (net) return { kind: 'network', en: `Pahuna couldn’t connect to Cynatech’s cloud (${net}).`, hi: `Pahuna, Cynatech के क्लाउड से नहीं जुड़ पाया (${net})।` };
  if (code === 'http_413' || code === 'FST_ERR_CTP_BODY_TOO_LARGE')
    return { kind: 'cloud', en: 'Too much data in one go; Pahuna now sends it in smaller parts.', hi: 'एक बार में बहुत ज़्यादा डेटा; Pahuna अब इसे छोटे हिस्सों में भेजता है।' };
  if (code === 'not_this_pc')
    return { kind: 'pc', en: 'The cloud doesn’t recognise this computer as the hotel’s activated PC. Call Cynatech.', hi: 'क्लाउड इस कंप्यूटर को होटल का चालू PC नहीं मानता। Cynatech को फ़ोन करें।' };
  if (code === 'too_many')
    return { kind: 'cloud', en: 'Too many tries from this connection; Pahuna waits a minute and tries again.', hi: 'इस कनेक्शन से बहुत ज़्यादा कोशिशें; Pahuna एक मिनट रुककर फिर कोशिश करेगा।' };
  if (code === 'stuck')
    return { kind: 'pc', en: 'The last sync stopped halfway; Pahuna started it again.', hi: 'पिछला सिंक बीच में रुक गया था; Pahuna ने उसे फिर शुरू किया।' };
  if (/^http_5\d\d$/.test(code) || code === 'internal')
    return { kind: 'cloud', en: `Cynatech’s cloud had a problem taking the data (${code}). Cynatech can see this; nothing is lost on this computer.`, hi: `Cynatech के क्लाउड में डेटा लेने में दिक्कत आई (${code})। Cynatech को यह दिखता है; इस कंप्यूटर पर कुछ नहीं खोया।` };
  return { kind: 'cloud', en: `The cloud didn’t accept the data (${code}). Nothing is lost on this computer; call Cynatech.`, hi: `क्लाउड ने डेटा नहीं लिया (${code})। इस कंप्यूटर पर कुछ नहीं खोया; Cynatech को फ़ोन करें।` };
}
/** Owner warning and Cynatech alert after this long without a sync (D-16). */
export const SYNC_STALE_HOURS = 72;

// ---- the owner's day ------------------------------------------------------------------------------
type Row = Record<string, unknown>;
export interface OwnerDayInput { today: LocalDate; rooms: Row[]; stays: Row[]; bookings: Row[]; guests: Row[]; lines: Row[]; documents: Row[] }
export interface OwnerDay {
  today: LocalDate;
  rooms: { total: number; outOfOrder: number; occupied: number; occupancyPct: number };
  arrivals: { expected: number; arrived: number };
  departures: { expected: number; left: number };
  sales: { invoices: number; totalPaise: number; taxPaise: number };
  collected: { totalPaise: number; byMode: Record<string, number> };
  inHouse: { room: string; guest: string; departure: LocalDate; nights: number }[];
  recentInvoices: { number: string; date: LocalDate; guest: string; totalPaise: number }[];
  next7: { date: LocalDate; occupied: number }[];
}

const str = (v: unknown) => (v == null ? '' : String(v));
const num = (v: unknown) => Number(v ?? 0);
/** A timestamp's date in India. */
export const istDay = (iso: unknown): LocalDate | null => (iso ? new Date(new Date(String(iso)).getTime() + 330 * 60_000).toISOString().slice(0, 10) : null);

export function ownerDay(x: OwnerDayInput): OwnerDay {
  const { today } = x;
  const rooms = x.rooms.filter(r => r.active !== false);
  const roomNo = new Map(rooms.map(r => [str(r.id), str(r.number)]));
  const guestOf = new Map(x.bookings.map(b => [str(b.id), str(b.guest_id)]));
  const guestName = new Map(x.guests.map(g => [str(g.id), str(g.name)]));
  const inHouse = x.stays.filter(s => s.status === 'in_house');
  const ooo = rooms.filter(r => r.ooo_reason).length;
  const sellable = Math.max(1, rooms.length - ooo);

  const docsToday = x.documents.filter(d => str(d.doc_date).slice(0, 10) === today);
  const lineById = new Map(x.lines.map(l => [str(l.id), l]));
  const byMode: Record<string, number> = {};
  for (const l of x.lines) {
    if (str(l.business_date).slice(0, 10) !== today) continue;
    const orig = l.kind === 'reversal' ? lineById.get(str(l.reverses_id)) : null;
    const kind = orig ? str(orig.kind) : str(l.kind), mode = str(orig?.pay_mode ?? l.pay_mode);
    if (kind !== 'payment' && kind !== 'refund') continue;
    // A reversed payment takes the money back out; a reversed refund puts it back.
    const sign = (kind === 'payment' ? 1 : -1) * (orig ? -1 : 1);
    byMode[mode] = (byMode[mode] ?? 0) + sign * num(l.amount_paise);
  }
  const holding = (s: Row, night: LocalDate) => (s.status === 'in_house' || s.status === 'confirmed') && str(s.arrival) <= night && (str(s.departure) > night || (s.status === 'in_house' && night === today));

  return {
    today,
    rooms: { total: rooms.length, outOfOrder: ooo, occupied: inHouse.length, occupancyPct: Math.round((inHouse.length / sellable) * 100) },
    arrivals: { expected: x.stays.filter(s => s.status === 'confirmed' && str(s.arrival) <= today && str(s.departure) > today).length,
      arrived: x.stays.filter(s => istDay(s.checked_in_at) === today).length },
    departures: { expected: inHouse.filter(s => str(s.departure) <= today).length, left: x.stays.filter(s => istDay(s.checked_out_at) === today).length },
    sales: { invoices: docsToday.length, totalPaise: docsToday.reduce((a, d) => a + num(d.total_paise), 0),
      taxPaise: docsToday.reduce((a, d) => a + num(d.cgst_paise) + num(d.sgst_paise) + num(d.igst_paise), 0) },
    collected: { totalPaise: Object.values(byMode).reduce((a, b) => a + b, 0), byMode },
    inHouse: inHouse.map(s => ({ room: roomNo.get(str(s.room_id)) ?? '—', guest: guestName.get(guestOf.get(str(s.booking_id)) ?? '') ?? '', departure: str(s.departure),
      nights: Math.max(1, Math.round((Date.parse(str(s.departure)) - Date.parse(str(s.arrival))) / 86_400_000)) }))
      .sort((a, b) => a.room.localeCompare(b.room, 'en', { numeric: true })),
    recentInvoices: [...x.documents].sort((a, b) => str(b.created_at).localeCompare(str(a.created_at))).slice(0, 8)
      .map(d => ({ number: str(d.number), date: str(d.doc_date).slice(0, 10), guest: str(d.recipient_name), totalPaise: num(d.total_paise) })),
    next7: Array.from({ length: 7 }, (_, i) => addDays(today, i)).map(date => ({ date, occupied: x.stays.filter(s => holding(s, date)).length })),
  };
}

// ---- online updates for the offline PC (1.3.0) ---------------------------------------------------------------------
/** The USB update's pahuna-update.json: signed with Cynatech's release key; the PC checks it before anything else. */
export interface UpdateFilePayload { product: 'pahuna-offline'; version: string; file: string; sha256: string; size: number; builtAt: string }
export interface SignedUpdateFile { payload: UpdateFilePayload; signature: string }
/** What a sync reply carries when Cynatech offers a build (Console → Releases). */
export interface UpdateOffer { file: SignedUpdateFile; url: string; whatsNew: string; whatsNewHi: string }
/**
 * What the hotel's screens show. Never installs by itself (the installer isn't code-signed yet, so Windows may ask a
 * question nobody is there to answer): the owner or an admin clicks Update now.
 */
export interface UpdateStatus {
  state: 'none' | 'downloading' | 'ready' | 'installing' | 'failed';
  installed: string;
  version?: string; whatsNew?: string; whatsNewHi?: string; size?: number;
  /** 0–100 while downloading. */
  progress?: number;
  /** Plain words for the owner when state is failed (a bad download, or the last install did not finish). */
  error?: string;
}
