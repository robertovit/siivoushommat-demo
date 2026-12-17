import { registerSW } from 'virtual:pwa-register';

/** Sovelluksen päivitykset: uusi versio asentuu taustalla ja otetaan käyttöön automaattisesti. */

const CHECK_INTERVAL_MS = 10 * 60_000;

export function startPwa() {
  let registration: ServiceWorkerRegistration | undefined;
  let lastCheck = 0;
  const check = () => {
    lastCheck = Date.now();
    registration?.update().catch(() => {});
  };

  // autoUpdate: kun uusi versio on asentunut, sivu ladataan uudelleen automaattisesti
  registerSW({
    immediate: true,
    onRegisteredSW: (_url, r) => {
      registration = r;
    },
  });
  check();

  // Puhelimessa sovellus voi olla auki päiviä, joten tarkistetaan myös palatessa sovellukseen
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > CHECK_INTERVAL_MS) check();
  });
  window.addEventListener('online', check);
}
