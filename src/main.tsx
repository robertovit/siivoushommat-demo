import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { closeStaleDays } from './db/actions';
import { db } from './db/db';
import { migrate } from './db/migrate';
import { seedIfEmpty } from './db/seed';
import { seedDemoHistory } from './demo/history';
import { startPwa } from './lib/pwa';
import { applyTheme, watchSystemTheme } from './lib/theme';
import { ErrorBoundary, ErrorScreen } from './ui/ErrorScreen';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

// Päivitykset heti, ettei tietokannan virhe estä uuden version saamista
try {
  startPwa();
} catch (e) {
  console.error('Service workerin rekisteröinti epäonnistui', e);
}

async function boot() {
  applyTheme();
  watchSystemTheme();
  // Jos tietokanta ei aukea, näytetään virhe heti (muuten sovellus jäisi lataamaan)
  await db.open();
  try {
    await seedIfEmpty();
    await migrate();
    await seedDemoHistory();
    await closeStaleDays();
  } catch (e) {
    // Käynnistystoimet eivät saa estää sovelluksen avautumista
    console.error('Käynnistystoiminto epäonnistui', e);
  }
  // Pyydä selainta olemaan tyhjentämättä tietoja
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  root.render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

boot().catch((e) => root.render(<ErrorScreen error={e} />));
