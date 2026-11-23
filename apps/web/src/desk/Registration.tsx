/**
 * What the guest and police registers need beyond name and phone, and Form C for a foreign guest. An Aadhaar QR or a
 * passport MRZ fills most of it; for an Indian guest the extra details are optional and folded away.
 */
import {
  checkBirthDate, checkDate, checkInt, checkIndianPhone, checkPastDate, checkText, FormCInput, istDate, needsVisa, optional, typeCode, VISA_TYPES, VISIT_PURPOSES,
  type Check, type RegistrationInput,
} from '@pahuna/domain';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../ui/Icon';
import { FormField, IndianPhoneInput, IntInput, TextInput, type FieldProps, type Form } from '../ui/form';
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

/** A checked field when the screen has a form (S14), a plain one otherwise. */
export function Chk({ form, name, label, hint, check, children }: { form?: Form; name: string; label: string; hint?: ReactNode; check: Check<unknown>; children: (p: FieldProps) => ReactNode }) {
  if (form) return <FormField form={form} name={name} label={label} hint={hint} check={check}>{children}</FormField>;
  return <Field label={label} hint={hint}>{(id, d) => children({ id, 'aria-describedby': d } as FieldProps)}</Field>;
}

export function RegisterDetails({ reg, onReg, formC, onFormC, cityHint, form, today = istDate() }: { reg: RegDraft; onReg: (r: RegDraft) => void; formC: FormCDraft; onFormC: (f: FormCDraft) => void; cityHint?: string; form?: Form; today?: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const foreign = reg.nationality !== 'IND';
  const [open, setOpen] = useState(false);
  const set = <K extends keyof RegDraft>(k: K, v: RegDraft[K]) => onReg({ ...reg, [k]: v });
  const filled = [reg.gender, reg.birthYear, reg.careOf, reg.address].filter(Boolean).length;
  const year = Number(today.slice(0, 4)), n = (k: string) => `registration.${k}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('reg.nationality')}>{(id, d) => <CountrySelect id={id} describedBy={d} value={reg.nationality} onChange={v => set('nationality', v)} lang={lang} />}</Field>
        <Chk form={form} name={n('comingFrom')} label={t('reg.comingFrom')} check={checkText(reg.comingFrom, 60)}>{p => <TextInput {...p} value={reg.comingFrom} onValue={v => set('comingFrom', v)} max={60} autoComplete="off" placeholder={cityHint} />}</Chk>
        <Chk form={form} name={n('goingTo')} label={t('reg.goingTo')} check={checkText(reg.goingTo, 60)}>{p => <TextInput {...p} value={reg.goingTo} onValue={v => set('goingTo', v)} max={60} autoComplete="off" />}</Chk>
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
          <Chk form={form} name={n('birthYear')} label={t('reg.birthYear')} check={optional(v => checkInt(v, year - 120, year))(reg.birthYear)}>{p => <IntInput {...p} digits={4} value={reg.birthYear} onValue={v => set('birthYear', v)} className="w-28" placeholder="1985" />}</Chk>
          {!foreign && <Chk form={form} name={n('careOf')} label={t('reg.careOf')} check={checkText(reg.careOf, 80)}>{p => <TextInput {...p} value={reg.careOf} onValue={v => set('careOf', v)} max={80} autoComplete="off" />}</Chk>}
          <div className="sm:col-span-3"><Chk form={form} name={n('address')} label={t('reg.address')} check={checkText(reg.address, 200)}>{p => <TextInput {...p} value={reg.address} onValue={v => set('address', v)} max={200} autoComplete="off" />}</Chk></div>
        </div>
      )}

      {foreign && <FormCFields nationality={reg.nationality} formC={formC} onFormC={onFormC} form={form} prefix="registration.formC" today={today} />}
    </div>
  );
}

/**
 * Form C (foreign guests): the main guest's, and each foreign person with them (D-60).
 * `prefix`: where these fields sit in the API body ('registration.formC' for the main guest, 'formC' for a companion).
 */
export function FormCFields({ nationality, formC, onFormC, form, prefix = 'formC', today = istDate() }: { nationality: string; formC: FormCDraft; onFormC: (f: FormCDraft) => void; form?: Form; prefix?: string; today?: string }) {
  const { t } = useTranslation();
  const v = (k: keyof FormCDraft) => String(formC[k]);
  const on = (k: keyof FormCDraft) => (x: string) => onFormC({ ...formC, [k]: x });
  const visa = needsVisa(nationality), req = <T,>(rule: (s: string) => Check<T>) => (visa ? rule : optional(rule));
  /** One Form C field: the API name, its label and rule, and the input. */
  const F = (k: keyof FormCDraft, check: Check<unknown>, input: (p: FieldProps) => ReactNode) =>
    <Chk form={form} name={`${prefix}.${k}`} label={t(`reg.${k}`)} check={check}>{input}</Chk>;
  const date = (k: keyof FormCDraft, check: Check<unknown>, max = '2199-12-31') =>
    F(k, check, p => <Input {...p} type="date" min="1900-01-01" max={max} value={v(k)} onChange={e => on(k)(e.target.value)} />);
  const text = (k: keyof FormCDraft, max: number, min = 0, placeholder?: string) =>
    F(k, checkText(v(k), max, min), p => <TextInput {...p} value={v(k)} onValue={on(k)} max={max} placeholder={placeholder} />);
  return (
      <div className="rounded-xl border border-brand/30 bg-brand-soft/40 p-4">
        <h4 className="mb-1 flex items-center gap-2 font-bold"><Icon name="shield" size={17} className="text-brand" />{t('reg.formC')}</h4>
        <p className="mb-3 text-sm text-muted">{t('reg.formCWhy')}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {date('birthDate', checkBirthDate(v('birthDate'), today), today)}
          {text('passportIssuedAt', 60, 2)}
          {date('passportIssuedOn', checkPastDate(v('passportIssuedOn'), today), today)}
          {visa && <>
            {F('visaNumber', req(s => checkText(s, 20, 1))(v('visaNumber')), p => <Input {...p} value={v('visaNumber')} onChange={e => on('visaNumber')(typeCode(e.target.value, 20))} maxLength={20} autoComplete="off" autoCapitalize="characters" className="num uppercase" />)}
            {F('visaType', req(s => checkText(s, 20, 1))(v('visaType')), p => (
              <select {...p} value={v('visaType')} onChange={e => on('visaType')(e.target.value)} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 aria-[invalid=true]:border-red">
                <option value="">—</option>{VISA_TYPES.map(x => <option key={x} value={x}>{t(`reg.visa.${x}`)}</option>)}
              </select>))}
            {text('visaIssuedAt', 60)}
            {date('visaIssuedOn', optional(s => checkPastDate(s, today))(v('visaIssuedOn')), today)}
            {date('visaExpires', req(checkDate)(v('visaExpires')))}
          </>}
          {date('arrivedIndiaOn', checkPastDate(v('arrivedIndiaOn'), today), today)}
          {text('portOfArrival', 60, 2, t('reg.portHint'))}
          {text('arrivedFrom', 80)}
          {text('nextDestination', 80)}
          {F('contactIndia', optional(checkIndianPhone)(v('contactIndia')), p => <IndianPhoneInput {...p} value={v('contactIndia')} onValue={on('contactIndia')} autoComplete="off" />)}
          <div className="sm:col-span-3">{text('addressAbroad', 200, 5)}</div>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm sm:col-span-3"><input type="checkbox" checked={!!formC.employedInIndia} onChange={e => onFormC({ ...formC, employedInIndia: e.target.checked })} className="size-5 accent-[var(--brand)]" />{t('reg.employed')}</label>
        </div>
      </div>
  );
}
