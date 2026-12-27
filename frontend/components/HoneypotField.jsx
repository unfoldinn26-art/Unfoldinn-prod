'use client';

import { useId } from 'react';

/**
 * Honeypot Anti-Bot Field.
 * Always calls onChange(stringValue) with the raw string value (never a SyntheticEvent).
 * Uses React useId() so multiple forms on a page never collide on DOM IDs.
 */
export default function HoneypotField({ value = '', onChange }) {
  const inputId = useId();
  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: 0,
        height: 0,
        opacity: 0,
        pointerEvents: 'none',
        zIndex: -9999,
        overflow: 'hidden'
      }}
      aria-hidden="true"
      tabIndex={-1}
    >
      <label htmlFor={inputId}>Leave this field blank</label>
      <input
        type="text"
        id={inputId}
        name="_hp_website"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange?.(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
      />
    </div>
  );
}
