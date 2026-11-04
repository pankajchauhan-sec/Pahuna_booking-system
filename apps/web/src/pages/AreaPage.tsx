/**
 * What a menu item opens until its module is built (S1 onwards): an honest "being built" page with a link to the demo,
 * or, when the plan lacks the module, the locked page that asks Cynatech to add it (design: never a dead end).
 */
import { useTranslation } from 'react-i18next';
import type { NavItem } from '../areas';
import { Icon } from '../ui/Icon';

export function Locked({ item }: { item: NavItem }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto mt-10 max-w-xl rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
      <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-surface-2 text-muted"><Icon name="lock" size={26} /></div>
      <h2 className="text-xl font-bold">{t(`locked.title_${item.module}`)}</h2>
      <p className="mx-auto mt-2 max-w-md text-muted">{t('locked.body')}</p>
      <p className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-brand"><Icon name="chat" size={16} />{t('locked.ask')}</p>
    </div>
  );
}

export function Soon({ item }: { item: NavItem }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto mt-10 max-w-xl rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
      <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-brand-soft text-brand"><Icon name={item.icon} size={26} /></div>
      <h2 className="text-xl font-bold">{t('soon.title', { area: t(`nav.${item.area}`) })}</h2>
      <p className="mx-auto mt-2 max-w-md text-muted">{t('soon.body')}</p>
    </div>
  );
}
