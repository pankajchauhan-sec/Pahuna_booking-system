/**
 * What the guest and police registers need beyond name and phone, and Form C for a foreign guest. An Aadhaar QR or a
 * passport MRZ fills most of it; for an Indian guest the extra details are optional and folded away.
 */
import { FormCInput, needsVisa, VISA_TYPES, VISIT_PURPOSES, type RegistrationInput } from '@pahuna/domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../ui/Icon';
import { Chip, Field, Input, Seg } from '../ui/kit';
import { CountrySelect } from './IdCapture';

export type FormCDraft = Record<keyof FormCInput, string | boolean>;
export const emptyFormC = (): FormCDraft => ({
  birthDate: '', passportIssuedAt: '', passportIssuedOn: '', visaNumber: '', visaType: '', visaIssuedAt: '', visaIssuedOn: '', visaExpires: '',
  arrivedIndiaOn: '', portOfArrival: '', arrivedFrom: '', nextDestination: '', addressAbroad: '', contactIndia: '', employedInIndia: false,
});
export type RegDraft = Omit<RegistrationInput, 'formC' | 'birthYear'> & { birthYear: string };
export const emptyReg = (): RegDraft => ({ nationality: 'IND', gender: null, birthYear: '', careOf: '', address: '', comingFrom: '', goingTo: '', purpose: null });

/** The body the API wants, or why it isn't ready yet. */
export function registrationBody(reg: RegDraft, formC: FormCDraft): { body: RegistrationInput | null; problem: string | null } {
  const year = reg.birthYear ? Number(reg.birthYear) : null;
  const base = { ...reg, birthYear: year && year > 1900 ? year : null };
  if (reg.nationality === 'IND') return { body: { ...base, formC: null }, problem: null };
  const r = FormCInput.safeParse(formC);
  if (!r.success) return { body: null, problem: r.error.issues[0]?.message ?? 'Form C' };
  if (needsVisa(reg.nationality) && (!r.data.visaNumber || !r.data.visaType || !r.data.visaExpires)) return { body: null, problem: 'visa' };
  return { body: { ...base, formC: r.data }, problem: null };
}

export function RegisterDetails({ reg, onReg, formC, onFormC, cityHint }: { reg: RegDraft; onReg: (r: RegDraft) => void; formC: FormCDraft; onFormC: (f: FormCDraft) => void; cityHint?: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const foreign = reg.nationality !== 'IND';
  const [open, setOpen] = useState(false);
  const set = <K extends keyof RegDraft>(k: K, v: RegDraft[K]) => onReg({ ...reg, [k]: v });
  const filled = [reg.gender, reg.birthYear, reg.careOf, reg.address].filter(Boolean).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('reg.nationality')}>{(id, d) => <CountrySelect id={id} describedBy={d} value={reg.nationality} onChange={v => set('nationality', v)} lang={lang} />}</Field>
        <Field label={t('reg.comingFrom')}>{id => <Input id={id} value={reg.comingFrom} onChange={e => set('comingFrom', e.target.value)} maxLength={60} autoComplete="off" placeholder={cityHint} />}</Field>
        <Field label={t('reg.goingTo')}>{id => <Input id={id} value={reg.goingTo} onChange={e => set('goingTo', e.target.value)} maxLength={60} autoComplete="off" />}</Field>
      </div>
      <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('reg.purpose')}</span>
        <div className="flex flex-wrap gap-2">{VISIT_PURPOSES.map(p => <Chip key={p} on={reg.purpose === p} onClick={() => set('purpose', reg.purpose === p ? null : p)}>{t(`reg.purposes.${p}`)}</Chip>)}</div></div>

      {!open && !foreign ? (
        <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-2 self-start text-sm font-semibold text-brand hover:underline">
          <Icon name="plus" size={15} />{t('reg.more')}{filled > 0 && <span className="text-muted">· {t('reg.filled', { count: filled })}</span>}</button>
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5 sm:col-span-2"><span className="text-sm font-semibold">{t('reg.gender')}</span>
            <Seg label={t('reg.gender')} value={reg.gender ?? ''} onChange={v => set('gender', (v || null) as RegDraft['gender'])}
              options={[{ v: 'M', label: t('reg.male') }, { v: 'F', label: t('reg.female') }, { v: 'T', label: t('reg.trans') }]} /></div>
          <Field label={t('reg.birthYear')}>{id => <Input id={id} value={reg.birthYear} onChange={e => set('birthYear', e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" className="num w-28" placeholder="1985" />}</Field>
          {!foreign && <Field label={t('reg.careOf')}>{id => <Input id={id} value={reg.careOf} onChange={e => set('careOf', e.target.value)} maxLength={80} autoComplete="off" />}</Field>}
          <div className="sm:col-span-3"><Field label={t('reg.address')}>{id => <Input id={id} value={reg.address} onChange={e => set('address', e.target.value)} maxLength={200} autoComplete="off" />}</Field></div>
        </div>
      )}

      {foreign && <FormCFields nationality={reg.nationality} formC={formC} onFormC={onFormC} />}
    </div>
  );
}

/** Form C (foreign guests): the main guest's, and each foreign person with them (D-60). */
export function FormCFields({ nationality, formC, onFormC }: { nationality: string; formC: FormCDraft; onFormC: (f: FormCDraft) => void }) {
  const { t } = useTranslation();
  const fc = (k: keyof FormCDraft) => ({ value: String(formC[k]), onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onFormC({ ...formC, [k]: e.target.value }) });
  return (
      <div className="rounded-xl border border-brand/30 bg-brand-soft/40 p-4">
        <h4 className="mb-1 flex items-center gap-2 font-bold"><Icon name="shield" size={17} className="text-brand" />{t('reg.formC')}</h4>
        <p className="mb-3 text-sm text-muted">{t('reg.formCWhy')}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('reg.birthDate')}>{id => <Input id={id} type="date" {...fc('birthDate')} />}</Field>
          <Field label={t('reg.passportIssuedAt')}>{id => <Input id={id} {...fc('passportIssuedAt')} maxLength={60} />}</Field>
          <Field label={t('reg.passportIssuedOn')}>{id => <Input id={id} type="date" {...fc('passportIssuedOn')} />}</Field>
          {needsVisa(nationality) && <>
            <Field label={t('reg.visaNumber')}>{id => <Input id={id} {...fc('visaNumber')} maxLength={20} className="num uppercase" />}</Field>
            <Field label={t('reg.visaType')}>{id => (
              <select id={id} {...fc('visaType')} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3">
                <option value="">—</option>{VISA_TYPES.map(v => <option key={v} value={v}>{t(`reg.visa.${v}`)}</option>)}
              </select>)}</Field>
            <Field label={t('reg.visaIssuedAt')}>{id => <Input id={id} {...fc('visaIssuedAt')} maxLength={60} />}</Field>
            <Field label={t('reg.visaIssuedOn')}>{id => <Input id={id} type="date" {...fc('visaIssuedOn')} />}</Field>
            <Field label={t('reg.visaExpires')}>{id => <Input id={id} type="date" {...fc('visaExpires')} />}</Field>
          </>}
          <Field label={t('reg.arrivedIndiaOn')}>{id => <Input id={id} type="date" {...fc('arrivedIndiaOn')} />}</Field>
          <Field label={t('reg.portOfArrival')}>{id => <Input id={id} {...fc('portOfArrival')} maxLength={60} placeholder={t('reg.portHint')} />}</Field>
          <Field label={t('reg.arrivedFrom')}>{id => <Input id={id} {...fc('arrivedFrom')} maxLength={80} />}</Field>
          <Field label={t('reg.nextDestination')}>{id => <Input id={id} {...fc('nextDestination')} maxLength={80} />}</Field>
          <Field label={t('reg.contactIndia')}>{id => <Input id={id} {...fc('contactIndia')} maxLength={20} inputMode="tel" className="num" />}</Field>
          <div className="sm:col-span-3"><Field label={t('reg.addressAbroad')}>{id => <Input id={id} {...fc('addressAbroad')} maxLength={200} />}</Field></div>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm sm:col-span-3"><input type="checkbox" checked={!!formC.employedInIndia} onChange={e => onFormC({ ...formC, employedInIndia: e.target.checked })} className="size-5 accent-[var(--brand)]" />{t('reg.employed')}</label>
        </div>
      </div>
  );
}
