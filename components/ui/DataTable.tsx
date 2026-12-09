'use client';

import React from 'react';

/**
 * One table for every screen.
 *
 * Rules it enforces so no screen has to:
 *  - fits its container: table-layout fixed, width 100%, no min-width in px
 *  - a column never clips the card edge: long text ellipsises inside its cell
 *  - header row has its own spacing; the sort icon never sits on the label
 *  - loading / empty / error render inside the table, one at a time
 *  - colours come from theme tokens only (see globals.css .ui-table)
 *
 * Column definitions are presentation; every value a cell shows comes from the
 * row data, so a new field or state needs no change here.
 */
export type Column<T> = {
  key: string;
  label: string;
  width?: string;
  align?: 'start' | 'center' | 'end';
  sortable?: boolean;
  render: (row: T, index: number) => React.ReactNode;
};

export type SortState = { field: string; dir: 'asc' | 'desc' } | null;

interface Props<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  sort?: SortState;
  onSort?: (field: string) => void;
  loading?: boolean;
  loadingText?: string;
  emptyText?: string;
  errorText?: string | null;
  ariaLabel?: string;
  onRowClick?: (row: T) => void;
}

export default function DataTable<T>({
  columns,
  rows,
  rowKey,
  sort = null,
  onSort,
  loading = false,
  loadingText = 'جارٍ التحميل...',
  emptyText = 'لا توجد بيانات',
  errorText = null,
  ariaLabel,
  onRowClick,
}: Props<T>) {
  const message = errorText || (loading ? loadingText : rows.length === 0 ? emptyText : null);

  return (
    <div className="ui-table-wrap">
      <table className="ui-table" aria-label={ariaLabel}>
        <colgroup>
          {columns.map((c) => (
            <col key={c.key} style={c.width ? { width: c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.field === c.key;
              return (
                <th
                  key={c.key}
                  scope="col"
                  data-align={c.align || 'start'}
                  aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  {c.sortable && onSort ? (
                    <button type="button" className="ui-th-btn" onClick={() => onSort(c.key)}>
                      <span className="ui-th-label">{c.label}</span>
                      <span className={`ui-th-sort${active ? ' is-active' : ''}`} aria-hidden="true">
                        {active ? (sort!.dir === 'asc' ? '▲' : '▼') : '⇅'}
                      </span>
                    </button>
                  ) : (
                    <span className="ui-th-label">{c.label}</span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {message ? (
            <tr className="ui-table-message">
              <td colSpan={columns.length} data-align="center">
                <span className={errorText ? 'ui-table-msg is-error' : 'ui-table-msg'}>{message}</span>
              </td>
            </tr>
          ) : (
            rows.map((row, i) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={onRowClick ? 'is-clickable' : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} data-align={c.align || 'start'}>
                    {c.render(row, i)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
