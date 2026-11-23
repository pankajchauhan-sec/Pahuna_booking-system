/**
 * The page a staff phone opens from the owner's pairing QR (…/pair#<code>). The one-time code signs this phone in as
 * that person; the code is after #, so it never reaches server logs. Nothing to type.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, type Me } from '../api';
import { homePath } from '../areas';
import { useSignedIn, useSite } from '../session';
import { Icon } from '../ui/Icon';
import { Note } from '../ui/kit';
import { AuthFrame, PropertyMark } from './SignIn';

export function Pair() {
  const { t } = useTranslation();
  const site = useSite(), signedIn = useSignedIn(), nav = useNavigate();
  const [err, setErr] = useState(''), [me, setMe] = useState<Me | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // React runs effects twice in development; the code works once
    started.current = true;
    const token = location.hash.slice(1);
    history.replaceState(null, '', '/pair'); // drop the code from the address bar at once
    // The same shape the API accepts (20 to 100 URL-safe characters): a cut-off or mangled link stops here, plainly.
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) { setErr(t('pair.noCode')); return; }
    api<Me>('/auth/pair', { method: 'POST', body: { token } })
      .then(m => { setMe(m); signedIn(m); setTimeout(() => void nav(homePath(m), { replace: true }), 1500); })
      .catch(e => setErr(e instanceof ApiError ? e.message : String(e)));
  }, [nav, signedIn, t]);

  return (
    <AuthFrame>
      <div className="glass rounded-2xl p-7 text-center text-[#E8EAF7]">
        {site.data && <div className="flex justify-center"><PropertyMark site={site.data} /></div>}
        {err ? <div className="mt-5 text-left"><Note tone="danger">{err}</Note></div>
          : me ? <><div className="mx-auto my-4 grid size-14 place-items-center rounded-full bg-[#12332A] text-[#6FD3A6]"><Icon name="check" size={28} /></div>
            <p className="text-lg font-semibold">{t('pair.done', { name: me.user.name })}</p><p className="mt-1 text-sm text-[#A6ABCB]">{t('pair.doneSub')}</p></>
          : <p className="mt-5 flex items-center justify-center gap-2"><span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />{t('pair.working')}</p>}
      </div>
    </AuthFrame>
  );
}
