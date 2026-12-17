import { Component, type ReactNode } from 'react';
import { exportBackup } from '../db/actions';

/** Poistaa service workerin ja sen välimuistin; IndexedDB:n tiedot säilyvät. */
async function resetCache() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = (await caches?.keys()) ?? [];
    await Promise.all(keys.map((k) => caches.delete(k)));
  } finally {
    location.reload();
  }
}

/** Näytetään tyhjän ruudun sijaan, jos sovellus kaatuu. */
export function ErrorScreen({ error }: { error: unknown }) {
  const err = error instanceof Error ? error : new Error(String(error));
  const download = async () => {
    try {
      const json = await exportBackup();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = `siivoushommat-varmuuskopio-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    } catch (e) {
      alert(`Varmuuskopio epäonnistui: ${(e as Error).message}`);
    }
  };
  return (
    <main className="app">
      <h1>Hups, sovellus kaatui</h1>
      <div className="card">
        <p style={{ marginTop: 0 }}>Tietosi ovat tallessa puhelimessa. Kokeile ladata uudelleen. Jos virhe toistuu, ota tästä ruudusta kuvakaappaus.</p>
        <div className="btn-row">
          <button className="btn primary" onClick={() => location.reload()}>
            Lataa uudelleen
          </button>
          <button className="btn" onClick={download}>
            Lataa varmuuskopio
          </button>
        </div>
        <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={resetCache}>
          Tyhjennä sovelluksen välimuisti (tiedot säilyvät)
        </button>
        <pre className="small muted" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginBottom: 0 }}>
          {err.message}
          {'\n'}
          {(err.stack ?? '').split('\n').slice(0, 6).join('\n')}
        </pre>
      </div>
    </main>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    return this.state.error ? <ErrorScreen error={this.state.error} /> : this.props.children;
  }
}
