import { useEffect, useRef } from 'react';
import type { Site } from '../db/schema';
import { mondayOf, toISODate } from '../lib/dates';
import type { Snapshot } from '../scheduler/context';
import { RECEIPT_COLUMNS, monthsBack, paperDate, receiptList, siteColumns } from '../scheduler/receipt';
import { Sheet } from '../ui/Sheet';

const MONTHS_SHOWN = 2;

/**
 * Kohteen kuittauslista samassa muodossa kuin paperilistassa: yksi pitkä lista viimeiset 2 kk,
 * rivi per päivä ja viikot erotettu viivalla (· = ylhäältä alas, + = plussalla).
 */
export function ReceiptSheet({ snap, site, refDate, onClose }: { snap: Snapshot; site: Site; refDate: string; onClose: () => void }) {
  const today = toISODate(new Date());
  const cols = RECEIPT_COLUMNS.filter((c) => siteColumns(snap, site.id).includes(c.id));
  const from = monthsBack(refDate, MONTHS_SHOWN);
  const rows = receiptList(snap, site.id, from, refDate, today);
  const end = useRef<HTMLDivElement>(null);
  // Uusimmat ovat alimpana kuten paperilla: avataan lista lopusta.
  // Aaltosulut tarvitaan: uusi Chrome palauttaa scrollIntoView'sta Promisen, jota React yrittäisi kutsua siivousfunktiona.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, []);
  return (
    <Sheet onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>{site.name} – kuittauslista</h3>
      <p className="muted small" style={{ marginTop: 2 }}>
        Kuten paperilla: {paperDate(from)} alkaen, uusimmat alimpana
      </p>
      <table className="kt">
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.id}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={cols.length} className="muted small">
                Ei merkintöjä
              </td>
            </tr>
          )}
          {rows.map((r, k) => (
            <tr key={r.date} className={k > 0 && mondayOf(rows[k - 1].date) !== mondayOf(r.date) ? 'new-week' : ''}>
              {cols.map((c) => {
                const cell = r.cells[c.id];
                return (
                  <td key={c.id} className={cell?.planned ? 'planned' : ''}>
                    {cell && (
                      <>
                        <span className="mk">{cell.mark}</span>
                        {paperDate(r.date)}
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="legend">
        <b>·</b> ylhäältä alas &nbsp; <b>+</b> ylhäältä alas plussalla &nbsp; <i>harmaa</i> = suunniteltu, ei vielä tehty
      </div>
      <button className="btn ghost big" style={{ marginTop: 12 }} onClick={onClose}>
        Sulje
      </button>
      <div ref={end} />
    </Sheet>
  );
}
