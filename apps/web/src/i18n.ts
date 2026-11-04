/** Hindi and English, chosen per person and remembered on this device. Hindi is tested first (design-system §1). */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import hi from './locales/hi.json';

export type Lang = 'en' | 'hi';
const KEY = 'pahuna-lang';
const saved = (): Lang | null => { try { const v = localStorage.getItem(KEY); return v === 'hi' || v === 'en' ? v : null; } catch { return null; } };

export function setLang(lang: Lang): void {
  try { localStorage.setItem(KEY, lang); } catch { /* private window: this visit only */ }
  void i18n.changeLanguage(lang);
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, hi: { translation: hi } },
  lng: saved() ?? (navigator.language.startsWith('hi') ? 'hi' : 'en'),
  fallbackLng: 'en',
  interpolation: { escapeValue: false }, // React escapes; the few strings with <b> are rendered through Rich
});
i18n.on('languageChanged', l => { document.documentElement.lang = l; });
document.documentElement.lang = i18n.language;

export default i18n;
