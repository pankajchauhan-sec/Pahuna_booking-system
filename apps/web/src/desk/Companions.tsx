/**
 * Others in the room (D-60): each extra adult and child, at check-in or later from the folio. The same ID rules as the
 * main guest (Aadhaar masked only, never photographed; passport checked against its MRZ, Form C for every foreigner).
 * An Indian child may come without an ID. Only masked numbers stay in memory here, except a passport's (for Form C).
 */
import { ADULT_AGE, AGE_MAX, checkInt, checkPersonName, CompanionInput, optional, RELATIONS, type Check, type Relation } from '@pahuna/domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../ui/Icon';
import { FormField, IntInput, TextInput, useForm } from '../ui/form';
import { Button, Chip, Field, Modal, Note, Seg } from '../ui/kit';
import { CountrySelect, emptyId, IdCapture, type IdFill, type IdValue } from './IdCapture';
import { emptyFormC, FormCFields, type FormCDraft } from './Registration';

export interface CompanionDraft {
  key: number; name: string; ageGroup: 'adult' | 'child'; age: string; gender: 'M' | 'F' | 'T' | null; relation: Relation | null; nationality: string;
  id: IdValue; noId: boolean; formC: FormCDraft;
}
let nextKey = 1;
export const emptyCompanion = (): CompanionDraft => ({ key: nextKey++, name: '', ageGroup: 'adult', age: '', gender: null, relation: null, nationality: 'IND', id: emptyId(), noId: false, formC: emptyFormC() });

/** What the API wants for one person, or the first thing still missing (the same check the server makes). */
export function companionBody(c: CompanionDraft): { body: unknown; problem: string | null } {
  const idProof = c.noId || !c.id.masked ? null : { type: c.id.type, masked: c.id.masked, ...(c.id.qrToken ? { qrToken: c.id.qrToken } : {}), ...(c.id.passport ? { passport: c.id.passport } : {}) };
  const body = { name: c.name.trim(), ageGroup: c.ageGroup, age: c.age ? Number(c.age) : null, gender: c.gender, relation: c.relation, nationality: c.nationality, idProof,
    formC: c.nationality !== 'IND' ? c.formC : null };
  if (!c.relation && c.name.trim()) return { body: null, problem: 'Pick how they are related' };
  const r = CompanionInput.safeParse(body);
  return r.success ? { body: r.data, problem: null } : { body: null, problem: r.error.issues[0]?.message ?? 'Check the details' };
}

/** The people listed so far, with "Add a person". `onRemove` only while they are still a draft (check-in). */
export function CompanionList({ people, onAdd, onRemove, onEdit }: { people: { key: string | number; name: string; sub: string; warn?: string | null }[]; onAdd?: () => void;
  onRemove?: (key: string | number) => void; onEdit?: (key: string | number) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      {people.length === 0 && <p className="text-sm text-muted">{t('companions.none')}</p>}
      {people.map(p => (
        <div key={p.key} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-brand"><Icon name="user" size={17} /></span>
          <button type="button" disabled={!onEdit} onClick={() => onEdit?.(p.key)} className="min-w-0 flex-1 text-left">
            <b className="block truncate">{p.name}</b><small className="block truncate text-muted">{p.sub}</small>
            {p.warn && <small className="block font-semibold text-due">{p.warn}</small>}
          </button>
          {onRemove && <button type="button" onClick={() => onRemove(p.key)} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-red-soft hover:text-red" aria-label={`${t('companions.remove')}: ${p.name}`}><Icon name="x" size={16} /></button>}
        </div>
      ))}
      {onAdd && <Button icon="plus" className="self-start" onClick={onAdd}>{t('companions.add')}</Button>}
    </div>
  );
}

/** One person: who they are to the main guest, adult or child, nationality, ID, Form C if foreign. */
export function CompanionSheet({ initial, today, busy, error, onClose, onSave }: { initial?: CompanionDraft; today: string; busy?: boolean; error?: string;
  onClose: () => void; onSave: (c: CompanionDraft, body: unknown) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const [c, setC] = useState<CompanionDraft>(initial ?? emptyCompanion());
  const set = <K extends keyof CompanionDraft>(k: K, v: CompanionDraft[K]) => setC(x => ({ ...x, [k]: v }));
  const foreign = c.nationality !== 'IND', child = c.ageGroup === 'child';
  const out = companionBody(c);
  const onFill = (f: IdFill) => setC(x => ({ ...x, name: x.name.trim() ? x.name : f.name ?? x.name, gender: f.gender ?? x.gender, nationality: f.nationality ?? x.nationality,
    formC: f.birthDate ? { ...x.formC, birthDate: f.birthDate } : x.formC,
    age: !x.age && f.birthDate ? String(Math.max(0, Number(today.slice(0, 4)) - Number(f.birthDate.slice(0, 4)) - (today.slice(5) < f.birthDate.slice(5) ? 1 : 0))) : x.age }));
  const f = useForm(), [tried, setTried] = useState(false);
  const nameOk = checkPersonName(c.name);
  // A child is under 18, an adult 18 to 120 (the server says the same).
  const ageOk: Check<unknown> = c.age && (child ? Number(c.age) >= ADULT_AGE : Number(c.age) < ADULT_AGE)
    ? { ok: false, code: 'age_range', params: child ? { min: 0, max: ADULT_AGE - 1 } : { min: ADULT_AGE, max: AGE_MAX } }
    : optional(v => checkInt(v, 0, AGE_MAX))(c.age);
  const save = () => { setTried(true); if (!out.problem) onSave(nameOk.ok ? { ...c, name: nameOk.value } : c, out.body); };
  return (
    <Modal wide="xl" title={initial ? t('companions.edit') : t('companions.addTitle')} sub={t('companions.sub')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" icon="check" busy={busy} onClick={() => { if (!f.submit(save)) setTried(true); }}>{t('companions.save')}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField form={f} name="name" label={t('checkin.name')} check={nameOk}>{p => <TextInput {...p} autoFocus value={c.name} onValue={v => set('name', v)} max={80} autoComplete="off" />}</FormField>
          <Field label={t('reg.nationality')}>{(id, d) => <CountrySelect id={id} describedBy={d} value={c.nationality} onChange={v => setC(x => ({ ...x, nationality: v, id: v !== 'IND' ? emptyId('passport') : x.id, noId: v !== 'IND' ? false : x.noId }))} lang={lang} />}</Field>
        </div>
        <div className="flex flex-wrap items-end gap-5">
          <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('companions.ageGroup')}</span>
            <Seg label={t('companions.ageGroup')} value={c.ageGroup} onChange={v => setC(x => ({ ...x, ageGroup: v, noId: v === 'adult' ? false : x.noId }))}
              options={[{ v: 'adult', label: t('companions.adult') }, { v: 'child', label: t('companions.child') }]} /></div>
          <div className="w-28"><FormField form={f} name="age" label={t('companions.age')} check={ageOk}>{p => <IntInput {...p} digits={3} value={c.age} onValue={v => set('age', v)} />}</FormField></div>
          <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('reg.gender')}</span>
            <Seg label={t('reg.gender')} value={c.gender ?? ''} onChange={v => set('gender', (v || null) as CompanionDraft['gender'])}
              options={[{ v: 'M', label: t('reg.male') }, { v: 'F', label: t('reg.female') }, { v: 'T', label: t('reg.trans') }]} /></div>
        </div>
        <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('companions.relation')}</span>
          <div className="flex flex-wrap gap-2">{RELATIONS.map(r => <Chip key={r} on={c.relation === r} onClick={() => set('relation', r)}>{t(`companions.rel.${r}`)}</Chip>)}</div></div>

        <section className="rounded-xl border border-line p-3">
          <h4 className="mb-2 font-bold">{t('checkin.idProof')}</h4>
          {child && !foreign && <label className="mb-3 flex cursor-pointer items-center gap-2.5 text-sm"><input type="checkbox" checked={c.noId} onChange={e => set('noId', e.target.checked)} className="size-5 accent-[var(--brand)]" />{t('companions.noId')}</label>}
          {!c.noId && <IdCapture value={c.id} onChange={v => set('id', v)} onFill={onFill} today={today} photos={false} form={f} />}
        </section>

        {foreign && <FormCFields nationality={c.nationality} formC={c.formC} onFormC={x => set('formC', x)} form={f} prefix="formC" today={today} />}
        {error && <Note tone="danger">{error}</Note>}
        {out.problem && (tried || c.name.trim().length > 1) && <p className="text-sm text-muted">{t('checkin.stillNeeded')}: <b className="text-due">{problemText(out.problem, t)}</b></p>}
      </div>
    </Modal>
  );
}

/** The schema's English messages, put in the person's language where we have a key for them. */
const PROBLEMS: Record<string, string> = {
  'Every adult needs an ID': 'companions.p.id', 'A foreign guest checks in with their passport': 'checkin.missing.passport', 'Pick how they are related': 'companions.p.relation',
  'Enter the full name': 'checkin.missing.name', 'Send only the masked ID number': 'checkin.missing.id', 'Enter the passport details': 'checkin.missing.id',
  'Fill in the Form C details for this foreign guest': 'checkin.missing.formC', 'Enter the visa number, type and expiry date': 'checkin.missing.formC',
};
const problemText = (p: string, t: (k: string) => string) => (PROBLEMS[p] ? t(PROBLEMS[p]!) : p);

/** "Spouse · Adult · Aadhaar XXXX XXXX 1199" or "Child · 9 yrs · no ID" for the list. */
export function companionSub(c: { relation: string | null; ageGroup: string; age: string | number | null; idLabel: string | null }, t: (k: string, o?: Record<string, unknown>) => string) {
  const child = c.ageGroup === 'child', hasAge = c.age !== null && c.age !== '';
  return [c.relation ? t(`companions.rel.${c.relation}`) : null, c.relation === 'child' && child ? null : t(child ? 'companions.child' : 'companions.adult'),
    hasAge ? t('companions.years', { age: c.age }) : null, c.idLabel ?? (child ? t('companions.noIdShort') : null)].filter(Boolean).join(' · ');
}
