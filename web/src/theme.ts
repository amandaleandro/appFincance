export type ThemePref = 'auto' | 'light' | 'dark';
const KEY = 'theme';

export function getTheme(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

/** Aplica a escolha no <html> e ajusta a cor da barra do navegador. "auto" segue o aparelho. */
export function applyTheme(pref: ThemePref = getTheme()): void {
  const root = document.documentElement;
  if (pref === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', pref);
  const dark = pref === 'dark' || (pref === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b1210' : getComputedStyle(root).getPropertyValue('--brand').trim() || '#0b6b4f');
}

export function setTheme(pref: ThemePref): void {
  try {
    if (pref === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* sem armazenamento: vale só até fechar o app */
  }
  applyTheme(pref);
}
