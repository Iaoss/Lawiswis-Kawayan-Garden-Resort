import React, { useCallback, useState } from 'react';
import { AppleCalendarPicker, fromDateKey } from './apple-calendar-picker.tsx';

// Drop-in replacements for <input type="date"> and <input type="time"> that
// open the Apple-style calendar (apple-calendar-picker.tsx) instead of the
// browser's own picker. They take the same props as the inputs they replace
// (value, onChange, onBlur, min, max, name, id, required, disabled, style,
// aria-*) and call onChange with { target: { name, value } }, value being
// "YYYY-MM-DD" (or "HH:MM" for times), like the real inputs.
//
// A hidden real input of the same type keeps the form's own checks working:
// "required" still stops the form from being sent, and the value still goes
// with the form under its name.

const formatDate = key => {
  const date = fromDateKey(key);
  return date ? date.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '';
};
const formatTime = value => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || ''));
  if (!match) return '';
  const hour = Number(match[1]) % 24;
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? 'PM' : 'AM'}`;
};

const CalendarIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: '0 0 auto', opacity: 0.6 }}>
    <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
  </svg>
);
const ClockIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: '0 0 auto', opacity: 0.6 }}>
    <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
  </svg>
);

const hiddenInput = {
  position: 'absolute', width: 1, height: 1, padding: 0, margin: 0, border: 0, opacity: 0, pointerEvents: 'none',
};

function PickerField({ kind, value = '', onChange, onBlur, min, max, name, id, required, disabled, style, className, placeholder, title, ...rest }) {
  const [open, setOpen] = useState(false);
  const isTime = kind === 'time';
  const emit = useCallback(next => {
    const target = { name, value: next, type: kind, id };
    onChange?.({ target, currentTarget: target, preventDefault() {}, stopPropagation() {} });
  }, [id, kind, name, onChange]);
  const close = useCallback(() => {
    setOpen(false);
    if (onBlur) {
      const target = { name, value, type: kind, id };
      onBlur({ target, currentTarget: target });
    }
  }, [id, kind, name, onBlur, value]);
  const shown = isTime ? formatTime(value) : formatDate(value);
  const ariaLabel = rest['aria-label'];

  return (
    <>
      <button
        type="button"
        id={id}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}${shown ? `: ${shown}` : ''}` : undefined}
        data-invalid={rest['aria-invalid'] ? 'true' : undefined}
        aria-describedby={rest['aria-describedby']}
        title={rest.title}
        className={className}
        onClick={() => setOpen(true)}
        onKeyDown={event => { if (event.key === 'ArrowDown' && event.altKey) { event.preventDefault(); setOpen(true); } }}
        style={{
          font: 'inherit', fontSize: 13, color: 'inherit', background: 'transparent', border: '1px solid #d1d5db', borderRadius: 8,
          padding: '8px 10px', minWidth: 150, boxSizing: 'border-box', textAlign: 'left', textTransform: 'none', letterSpacing: 'normal',
          ...style,
          display: style?.display === 'inline-block' || style?.display === 'inline-flex' ? 'inline-flex' : 'flex',
          alignItems: 'center', justifyContent: 'space-between', gap: 8,
          cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.55 : style?.opacity,
          ...(rest['aria-invalid'] ? { borderColor: '#dc2626' } : {}),
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: shown ? 1 : 0.55 }}>
          {shown || placeholder || (isTime ? 'Choose a time' : 'Choose a date')}
        </span>
        {isTime ? <ClockIcon /> : <CalendarIcon />}
      </button>
      <input
        type={kind}
        tabIndex={-1}
        aria-hidden="true"
        name={name}
        value={value || ''}
        min={min}
        max={max}
        required={required}
        disabled={disabled}
        onChange={event => emit(event.target.value)}
        onFocus={() => { if (!disabled) setOpen(true); }}
        style={hiddenInput}
      />
      <AppleCalendarPicker
        isOpen={open}
        onClose={close}
        mode={isTime ? 'time' : 'date'}
        value={isTime ? undefined : value}
        time={isTime ? value : undefined}
        min={min}
        max={max}
        title={title || ariaLabel}
        onDateChange={isTime ? undefined : emit}
        onTimeChange={isTime ? emit : undefined}
      />
    </>
  );
}

export function DateField(props) {
  return <PickerField kind="date" {...props} />;
}

export function TimeField(props) {
  return <PickerField kind="time" {...props} />;
}

export default DateField;
