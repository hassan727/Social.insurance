'use client';

import { useEffect } from 'react';

/**
 * Gives every table a label on each cell (taken from its column header) and
 * marks it data-rt="cards". The phone rules in globals.css turn marked tables
 * into cards, so any table on any page, now or later, behaves the same way.
 * A table can opt out with data-rt="off".
 */
function label(cell: HTMLElement): string {
  return (cell.innerText || cell.textContent || '').replace(/\s+/g, ' ').trim();
}

function prepare(table: HTMLTableElement) {
  if (table.dataset.rt === 'off') return;
  const headRow = table.tHead?.rows[table.tHead.rows.length - 1] ?? table.rows[0];
  if (!headRow) return;
  const heads: string[] = [];
  Array.from(headRow.cells).forEach((c) => {
    const span = Math.max(1, (c as HTMLTableCellElement).colSpan || 1);
    for (let i = 0; i < span; i++) heads.push(label(c));
  });
  table.dataset.rt = 'cards';
  const sections: HTMLTableSectionElement[] = Array.from(table.tBodies);
  if (table.tFoot) sections.push(table.tFoot);
  sections.forEach((body) => {
    Array.from(body.rows).forEach((row) => {
      let col = 0;
      Array.from(row.cells).forEach((cell) => {
        const text = heads[col] ?? '';
        if (cell.getAttribute('data-label') !== text) cell.setAttribute('data-label', text);
        col += Math.max(1, (cell as HTMLTableCellElement).colSpan || 1);
      });
    });
  });
}

export default function ResponsiveTables() {
  useEffect(() => {
    let raf = 0;
    const run = () => {
      raf = 0;
      document.querySelectorAll('table').forEach((t) => prepare(t as HTMLTableElement));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(run);
    };
    run();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return null;
}
