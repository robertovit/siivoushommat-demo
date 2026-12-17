// Teeman valinta: auto = seuraa puhelimen asetusta.
export type Theme = 'auto' | 'light' | 'dark';

const KEY = 'theme';
const THEME_COLOR = '#001C43';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function getTheme(): Theme {
  const t = localStorage.getItem(KEY);
  return t === 'light' || t === 'dark' ? t : 'auto';
}

export function applyTheme(theme: Theme = getTheme()): void {
  const root = document.documentElement;
  if (theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = theme;
  // Teema: tilapalkki tummansininen (#001C43) sekä vaaleassa että tummassa teemassa
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR);
}

export function setTheme(theme: Theme): void {
  if (theme === 'auto') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, theme);
  applyTheme(theme);
}

/** Päivitä yläpalkin väri, kun puhelimen teema vaihtuu. */
export function watchSystemTheme(): void {
  media().addEventListener('change', () => applyTheme());
}

/** Onko tumma teema käytössä nyt (oma valinta tai puhelimen asetus). */
export function isDarkNow(): boolean {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : media().matches;
}

/** Kutsuu fn:ää, kun teema vaihtuu; palauttaa lopetusfunktion. */
export function onThemeChange(fn: () => void): () => void {
  const m = media();
  m.addEventListener('change', fn);
  const mo = new MutationObserver(fn);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    m.removeEventListener('change', fn);
    mo.disconnect();
  };
}
