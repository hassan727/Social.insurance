'use client';

import React from 'react';

/**
 * One select field for every screen.
 *
 * It shows exactly one message at a time, in one place: error, else loading,
 * else hint. The placeholder never sits under a message, and no screen adds its
 * own overlapping label or warning next to the control.
 *
 * Options always come from the caller's data, so a new account, month or state
 * appears without touching this component.
 */
export type SelectOption = { value: string; label: string };

interface Props {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  loading?: boolean;
  loadingText?: string;
  error?: string | null;
  hint?: string | null;
  required?: boolean;
  disabled?: boolean;
}

export default function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  placeholder = 'اختر...',
  loading = false,
  loadingText = 'جارٍ التحميل...',
  error = null,
  hint = null,
  required = false,
  disabled = false,
}: Props) {
  const message = error || (loading ? loadingText : hint);
  const tone = error ? 'error' : loading ? 'muted' : 'muted';
  const invalid = Boolean(error) || (required && !value);

  return (
    <div className="ui-field" data-invalid={invalid ? 'true' : 'false'}>
      <label className="ui-field-label" htmlFor={id}>
        {label}
        {required ? <span className="ui-field-req" aria-hidden="true"> *</span> : null}
      </label>
      <div className="ui-field-control">
        <select
          id={id}
          className="ui-field-select"
          value={value}
          disabled={disabled || loading}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{placeholder}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      <p className="ui-field-msg" data-tone={tone} role={error ? 'alert' : undefined}>
        {message || '\u00A0'}
      </p>
    </div>
  );
}
