/**
 * The WhatsApp invite link (…/invite#<token>) lands here: choose a password and you're in. The token never reaches server
 * logs (it's after #). The same page takes the owner's reset link from Cynatech (…/reset#<token>, S9).
 */
import { checkPassword, type Check } from '@pahuna/domain';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, type Me } from '../api';
import { homePath } from '../areas';
import { useSignedIn, useSite } from '../session';
import { FormField, useForm } from '../ui/form';
import { Button, Field, Input, Note } from '../ui/kit';

/** The second password box: the caller shows its own "the two passwords differ" text when this fails. */
export const sameAs = (first: string, second: string): Check => (first === second ? { ok: true, value: second } : { ok: false, code: 'required' });
import { AuthFrame, PropertyMark } from './SignIn';

export function Invite({ mode = 'invite' }: { mode?: 'invite' | 'reset' }) {
  const { t } = useTranslation();
  const site = useSite(), signedIn = useSignedIn(), nav = useNavigate();
  const token = location.hash.slice(1);
  const [pw, setPw] = useState(''), [again, setAgain] = useState(''), [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ form?: string }>({});
  const f = useForm(), pwOk = checkPassword(pw);
  const againErr = f.error('again', sameAs(pw, again)) ? t('invite.mismatch') : null;

  const save = async () => {
    setBusy(true); setErr({});
    try {
      const me = await api<Me>(mode === 'reset' ? '/auth/reset-password' : '/auth/accept-invite', { method: 'POST', body: { token, password: pw } });
      history.replaceState(null, '', `/${mode}`); // drop the used token from the address bar
      signedIn(me);
      void nav(homePath(me), { replace: true });
    } catch (e) { if (!f.fromServer(e)) setErr({ form: e instanceof ApiError ? e.message : String(e) }); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); f.submit(save); };

  return (
    <AuthFrame>
      <form onSubmit={e => void submit(e)} noValidate className="glass rounded-2xl p-7 shadow-2xl">
        <div className="mb-5 flex items-center gap-4">
          {site.data && <PropertyMark site={site.data} />}
          <div><h1 className="text-2xl font-bold text-white">{t(mode === 'reset' ? 'invite.resetTitle' : 'invite.title')}</h1>{site.data && <p className="text-[#A6ABCB]">{site.data.name}</p>}</div>
        </div>
        <p className="mb-5 text-[#C9C6F5]">{t(mode === 'reset' ? 'invite.resetSub' : 'invite.sub')}</p>
        {token.length < 20 ? <Note tone="danger"><span className="text-[#F8D4D0]">{t('invite.noToken')}</span></Note> : (
          <div className="flex flex-col gap-4 [&_label]:text-[#D6D8EE]">
            {err.form && <Note tone="danger"><span className="text-[#F8D4D0]">{err.form}</span></Note>}
            <FormField form={f} name="password" label={t('invite.password')} hint={t('invite.rules')} check={pwOk}>
              {p => <Input {...p} type="password" value={pw} onChange={e => setPw(e.target.value)} maxLength={128} autoComplete="new-password" autoFocus />}
            </FormField>
            <Field label={t('invite.confirm')} error={againErr}>
              {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('again')} type="password" value={again} onChange={e => setAgain(e.target.value)} maxLength={128} autoComplete="new-password" />}
            </Field>
            <Button kind="primary" type="submit" busy={busy} className="mt-1 min-h-12 w-full text-base">{t('invite.submit')}</Button>
          </div>
        )}
      </form>
    </AuthFrame>
  );
}
