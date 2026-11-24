/** S14: checked fields filter typing, show bilingual errors linked to the input, and block an invalid submit. */
import { checkMobile, checkRupees } from '@pahuna/domain';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../src/i18n';
import { FormField, MoneyInput, PhoneInput, translateServerMessage, useForm } from '../src/ui/form';

afterEach(cleanup);

function Demo({ onSave }: { onSave: (v: { phone: string; paise: number }) => void }) {
  const f = useForm();
  const [phone, setPhone] = useState(''), [amount, setAmount] = useState('');
  const p = checkMobile(phone), a = checkRupees(amount);
  return (
    <div>
      <FormField form={f} name="amount" label="Amount" check={a}>{x => <MoneyInput {...x} value={amount} onValue={setAmount} />}</FormField>
      <FormField form={f} name="phone" label="Phone" check={p}>{x => <PhoneInput {...x} value={phone} onValue={setPhone} />}</FormField>
      <button type="button" onClick={() => f.submit(() => p.ok && a.ok && onSave({ phone: p.value, paise: a.value }))}>Save</button>
    </div>
  );
}

function Required({ onSave }: { onSave: (v: string) => void }) {
  const f = useForm();
  const [pw, setPw] = useState('');
  return (
    <div>
      <FormField form={f} name="password" label="Password" check={pw ? null : { ok: false, code: 'required' }}>{x => <input {...x} value={pw} onChange={e => setPw(e.target.value)} />}</FormField>
      <button type="button" onClick={() => f.submit(() => onSave(pw))}>Go</button>
    </div>
  );
}

describe('checked fields', () => {
  it('a check that becomes null once the field is filled clears its earlier error (console sign-in)', async () => {
    await i18n.changeLanguage('en');
    const save = vi.fn();
    render(<Required onSave={save} />);
    fireEvent.click(screen.getByText('Go'));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText('This is needed')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Secret#2027' } });
    expect(screen.queryByText('This is needed')).toBeNull();
    fireEvent.click(screen.getByText('Go'));
    expect(save).toHaveBeenCalledWith('Secret#2027');
  });

  it('phone: digits only, stops at 10, a pasted +91 is cleaned, shown as 98370 10001', async () => {
    await i18n.changeLanguage('en');
    render(<Demo onSave={() => {}} />);
    const phone = screen.getByLabelText('Phone') as HTMLInputElement;
    expect(phone.inputMode).toBe('numeric');
    fireEvent.change(phone, { target: { value: '98a370100019' } });
    expect(phone.value).toBe('98370 10001');
    fireEvent.paste(phone, { clipboardData: { getData: () => '+91 98370-22222' } });
    expect(phone.value).toBe('98370 22222');
  });
  it('money: one point, two decimals', async () => {
    render(<Demo onSave={() => {}} />);
    const amt = screen.getByLabelText('Amount') as HTMLInputElement;
    fireEvent.change(amt, { target: { value: '12.345' } });
    expect(amt.value).toBe('12.34');
    expect(amt.inputMode).toBe('decimal');
  });
  it('an invalid submit is not sent: errors show, linked by aria-describedby, and focus goes to the first bad field', async () => {
    const save = vi.fn();
    render(<Demo onSave={save} />);
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '98370' } });
    fireEvent.click(screen.getByText('Save'));
    expect(save).not.toHaveBeenCalled();
    const amt = screen.getByLabelText('Amount');
    expect(document.activeElement).toBe(amt);
    expect(amt.getAttribute('aria-invalid')).toBe('true');
    const phone = screen.getByLabelText('Phone');
    expect(document.getElementById(phone.getAttribute('aria-describedby')!)?.textContent).toContain('10-digit mobile');
  });
  it('a valid form is sent with clean values', async () => {
    const save = vi.fn();
    render(<Demo onSave={save} />);
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '09837010001' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '2500.5' } });
    fireEvent.click(screen.getByText('Save'));
    expect(save).toHaveBeenCalledWith({ phone: '9837010001', paise: 250_050 });
  });
  it('errors in Hindi, and the API’s English messages translated back', async () => {
    await i18n.changeLanguage('hi');
    render(<Demo onSave={() => {}} />);
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getAllByRole('alert').map(e => e.textContent).join(' ')).toContain('यह भरना ज़रूरी है');
    expect(translateServerMessage('At most ₹10,00,000', 'hi')).toBe('ज़्यादा से ज़्यादा ₹10,00,000');
    expect(translateServerMessage('Something else', 'hi')).toBe('Something else');
    await i18n.changeLanguage('en');
  });
});
