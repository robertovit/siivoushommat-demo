import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

// Portaali bodyyn: Tänään-näkymän paneeli on oma pinoamiskontekstinsa, jonka sisältä alanavigaatio jäisi paneelin päälle
export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog">
        {children}
      </div>
    </div>,
    document.body,
  );
}
