/**
 * Cynatech's "Open as client" link (…/support#<token>) lands here (S9). The one-time token, after the #, never reaches
 * server logs; it is exchanged for a support session on this hotel's own address, then the app opens as usual with a
 * banner saying whose session it is and until when.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, type Me } from '../api';
import { homePath } from '../areas';
import { useSignedIn } from '../session';
import { Note } from '../ui/kit';
import { AuthFrame } from './SignIn';

export function SupportLanding() {
  const { t } = useTranslation();
  const signedIn = useSignedIn(), nav = useNavigate(), once = useRef(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (once.current) return; once.current = true;
    const token = location.hash.slice(1);
    history.replaceState(null, '', '/support');
    if (token.length < 20) { setErr(t('support.noToken')); return; }
    api<Me>('/auth/support', { method: 'POST', body: { token } })
      .then(me => { signedIn(me); void nav(homePath(me), { replace: true }); })
      .catch(e => setErr(e instanceof ApiError ? e.message : String(e)));
  }, [nav, signedIn, t]);
  return (
    <AuthFrame>
      <div className="glass rounded-2xl p-7 shadow-2xl">
        <h1 className="mb-3 text-2xl font-bold text-white">{t('support.opening')}</h1>
        {err ? <Note tone="danger"><span className="text-[#F8D4D0]">{err}</span></Note> : <p className="text-[#C9C6F5]">{t('common.loading')}</p>}
      </div>
    </AuthFrame>
  );
}
