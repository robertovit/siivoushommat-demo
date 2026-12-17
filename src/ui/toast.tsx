// Lyhyet palauteviestit toiminnoista ("Saavuit kohteeseen", "Aula aloitettu" …) + kevyt värinä.
import { useEffect, useState } from 'react';

type Kind = 'info' | 'ok' | 'run';
interface Toast {
  id: number;
  text: string;
  kind: Kind;
}

let seq = 0;
let toasts: Toast[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const DURATION = 2800;

/** durationMs: näkyvyysaika (oletus 2,8 s); esim. paperiin kirjattava muistutus näkyy pidempään. */
export function toast(text: string, kind: Kind = 'info', durationMs = DURATION): void {
  const t = { id: ++seq, text, kind };
  toasts = [...toasts, t].slice(-3);
  emit();
  try {
    navigator.vibrate?.(kind === 'ok' ? [20, 40, 20] : 25);
  } catch {
    /* värinä ei käytettävissä */
  }
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== t.id);
    emit();
  }, durationMs);
}

export function Toaster() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return (
    <div className="toaster" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
