import { useEffect, useRef, useState } from 'react';
import * as A from '../db/actions';
import { track } from '../db/usage';
import { formatClock, formatDateFi, toISODate } from '../lib/dates';
import type { Snapshot } from '../scheduler/context';
import { GENERAL_HEADING, groupOrders, openOrders, orderMessage, orderSendDay, orderSuggestions, sentThisMonth } from '../scheduler/orders';
import { whatsAppUrl } from '../scheduler/reports';
import { Sheet } from './Sheet';
import { toast } from './toast';

/**
 * Tilauslista: kohdekohtaiset tilaukset kuun mittaan, lähetys WhatsAppiin kerran kuussa kuun viimeisellä viikolla.
 */
export function OrdersSheet({ snap, defaultSiteId = null, onClose }: { snap: Snapshot; defaultSiteId?: string | null; onClose: () => void }) {
  const today = toISODate(new Date());
  const [siteId, setSiteId] = useState<string | null>(defaultSiteId);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    track('orders.open');
  }, []);

  const open = openOrders(snap.orders);
  const groups = groupOrders(open, snap.sites);
  const message = orderMessage(open, snap.sites);
  const suggestions = orderSuggestions(snap.orders);
  const lastSent = sentThisMonth(snap.orders, today);
  const sendDay = orderSendDay(snap, today);

  const add = async () => {
    if (!text.trim()) return;
    await A.addOrder(siteId, text);
    track('orders.add');
    setText('');
    input.current?.focus();
  };

  return (
    <Sheet onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>🛒 Tilauslista</h3>
      <p className="muted small" style={{ marginTop: 2 }}>
        Lähetetään WhatsAppiin kerran kuussa kuun viimeisellä viikolla, mahdollisimman myöhään: viimeistään {formatDateFi(sendDay)}.
      </p>

      <div className="card order-add">
        <label htmlFor="order-site">Kohde</label>
        {/* Valittuna näkyy vain yksi kohde, muut ovat pudotusvalikon takana. */}
        <select id="order-site" value={siteId ?? ''} onChange={(e) => setSiteId(e.target.value || null)}>
          <option value="">{GENERAL_HEADING}</option>
          {snap.sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label>Tilaus</label>
        <div className="row" style={{ gap: 8 }}>
          <input
            ref={input}
            value={text}
            placeholder="esim. WC-paperi 2 säkkiä"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            style={{ flex: 1 }}
          />
          <button className="btn primary" disabled={!text.trim()} onClick={add}>
            Lisää
          </button>
        </div>
        {suggestions.length > 0 && (
          <div className="chips" style={{ marginTop: 8 }}>
            {suggestions.map((s) => (
              <button
                key={s}
                className="chip"
                onClick={() => {
                  setText(s);
                  input.current?.focus();
                }}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      {groups.length === 0 ? (
        <p className="muted">Ei tilauksia tälle kuulle.</p>
      ) : (
        groups.map((g) => (
          <div key={g.siteId ?? 'general'} className="order-group">
            <b>{g.heading}</b>
            {g.items.map((i) => (
              <div key={i.id} className="order-row">
                <span className="grow">– {i.text}</span>
                <button className="btn ghost sm" aria-label={`Poista ${i.text}`} onClick={() => A.deleteOrder(i.id)}>
                  ✕
                </button>
              </div>
            ))}
          </div>
        ))
      )}

      {open.length > 0 && (
        <>
          <details className="order-preview">
            <summary>Näytä viesti</summary>
            <pre>{message}</pre>
          </details>
          <div className="btn-row" style={{ marginTop: 10 }}>
            <button
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(message);
                  toast('Viesti kopioitu');
                } catch {
                  toast('Kopiointi ei onnistunut');
                }
              }}
            >
              Kopioi
            </button>
            <a
              className="btn primary"
              href={whatsAppUrl(message)}
              target="_blank"
              rel="noopener"
              onClick={() => {
                track('orders.send');
                A.markOrdersSent(open.map((i) => i.id)).then(() => toast('📣 Tilauslista lähetetty – valitse ryhmä WhatsAppissa', 'ok'));
              }}
            >
              📣 Lähetä WhatsAppiin
            </a>
          </div>
        </>
      )}

      {lastSent && (
        <p className="small muted">
          Lähetetty {formatDateFi(toISODate(new Date(lastSent)))} klo {formatClock(lastSent)}.{' '}
          <button className="linklike" onClick={() => A.undoOrdersSent(lastSent).then(() => toast('Lähetys kumottu, tilaukset palasivat listalle'))}>
            Kumoa
          </button>
        </p>
      )}

      <button className="btn ghost big" style={{ marginTop: 12 }} onClick={onClose}>
        Sulje
      </button>
    </Sheet>
  );
}
