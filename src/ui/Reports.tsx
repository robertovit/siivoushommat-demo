import * as A from '../db/actions';
import { track } from '../db/usage';
import { formatDateFi, toISODate } from '../lib/dates';
import { type AddressReport, reportKey, whatsAppUrl } from '../scheduler/reports';
import { toast } from './toast';

/** Osoitteen kuukausityö-ilmoitus: Ilmoita (avaa WhatsAppin valmiilla viestillä) / ilmoitettu / tilanne. */
export function ReportRow({ r }: { r: AddressReport }) {
  const key = reportKey(r.month, r.address);
  return (
    <div className="spread report-row">
      <div className="grow">
        <b>{r.address}</b>
        <div className="small muted">
          {r.reportedAt
            ? `✓ ilmoitettu ${formatDateFi(toISODate(new Date(r.reportedAt)))}`
            : r.complete
              ? `kaikki ${r.total} kuukausityötä tehty`
              : `${r.done}/${r.total} kuukausityötä tehty`}
        </div>
      </div>
      {r.reportedAt ? (
        <button className="btn ghost sm" onClick={() => A.setReported(key, false).then(() => toast(`${r.address}: ilmoitusmerkintä poistettu`))}>
          Kumoa
        </button>
      ) : r.complete ? (
        <div className="row">
          <button
            className="btn ghost sm"
            onClick={() => {
              track('report.mark');
              A.setReported(key, true).then(() => toast(`✓ ${r.address} merkitty ilmoitetuksi`, 'ok'));
            }}
            title="Ilmoitettu jo muuten"
          >
            Jo ilmoitettu
          </button>
          <a
            className="btn primary sm"
            href={whatsAppUrl(r.text)}
            target="_blank"
            rel="noopener"
            onClick={() => {
              track('report.whatsapp');
              A.setReported(key, true).then(() => toast(`📣 ${r.text} – valitse ryhmä WhatsAppissa`, 'ok'));
            }}
          >
            📣 Ilmoita
          </a>
        </div>
      ) : null}
    </div>
  );
}
