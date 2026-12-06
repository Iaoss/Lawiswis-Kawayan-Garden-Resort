"use client";
// Apple-style calendar picker (from the apple-calendar-picker component).
// Changes for this project:
// - shown over the whole page (a portal), above other dialogs, with a soft
//   backdrop and an Apple-like spring when it opens;
// - colors follow the site: the portal's accent (--accent) or the resort
//   green, with readable text on it; dark when the staff portal is dark;
// - min / max dates (days outside are greyed out), today is marked, and the
//   chosen day is the one passed in (value) instead of a fixed demo date;
// - the Time row only shows when asked (showTime); mode "time" shows only
//   the time. It reads and writes "HH:MM" (24-hour), like <input type="time">;
// - the theme toggle is off by default (the portal has its own dark mode);
// - keyboard: Esc closes, arrow keys move the day, Enter picks it.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

// --- ICONS (Zero external packages needed, pure inline SVGs) ---
const ChevronLeftIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>;
const ChevronRightIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>;
const DropdownArrowIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>;
const SunIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M4.93 4.93l1.41 1.41"/><path d="M17.66 17.66l1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="M6.34 17.66l-1.41 1.41"/><path d="M19.07 4.93l-1.41 1.41"/></svg>;
const MoonIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>;

// --- MONTH NAMES ---
export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

// --- HELPERS ---
const getDaysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
const getFirstDayOfMonth = (year: number, month: number) => new Date(year, month, 1).getDay();
const pad = (n: number | string) => String(n).padStart(2, '0');
export const toDateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const fromDateKey = (key?: string | null) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(key || ''));
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};
// "14:05" → { hours: "02", minutes: "05", ampm: "PM" }.
const splitTime = (value?: string) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || ''));
  if (!match) return { hours: '', minutes: '', ampm: 'AM' };
  const h24 = Number(match[1]) % 24;
  return { hours: pad(h24 % 12 || 12), minutes: match[2], ampm: h24 >= 12 ? 'PM' : 'AM' };
};
const joinTime = (hours: string, minutes: string, ampm: string) => {
  const h = Number(hours);
  const m = Number(minutes);
  if (!hours || !minutes || !(h >= 1 && h <= 12) || !(m >= 0 && m <= 59)) return '';
  return `${pad((h % 12) + (ampm === 'PM' ? 12 : 0))}:${pad(m)}`;
};

// The site's accent color, with black or white text that reads on it.
function useSiteColors(isOpen: boolean, accent?: string, forceDark?: boolean) {
  const [colors, setColors] = useState({ accent: accent || '#3B4530', onAccent: '#fff', dark: Boolean(forceDark) });
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const root = document.documentElement;
    // Staff portal: its accent color (Settings). Guest website: resort green.
    const inPortal = /^\/(admin|receptionist)(\/|$)/.test(window.location.pathname);
    const cssAccent = inPortal ? getComputedStyle(root).getPropertyValue('--accent').trim() : '';
    const color = accent || (/^#|^rgb|^hsl/.test(cssAccent) ? cssAccent : '') || '#3B4530';
    let onAccent = '#fff';
    const hex = /^#([0-9a-f]{6})$/i.exec(color);
    if (hex) {
      const [r, g, b] = [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16) / 255);
      if (0.299 * r + 0.587 * g + 0.114 * b > 0.6) onAccent = '#0a1a0a';
    }
    const dark = forceDark ?? (root.getAttribute('data-theme') === 'dark' || root.classList.contains('dark'));
    setColors({ accent: color, onAccent, dark });
  }, [isOpen, accent, forceDark]);
  return colors;
}

export interface AppleCalendarPickerProps {
  isOpen: boolean;
  onClose: () => void;
  // The original callback: { date, time } on every change.
  onDateTimeSelect?: (value: { date: Date; time: string }) => void;
  // This project: the chosen day as "YYYY-MM-DD" (picking a day closes the
  // picker unless showTime is on).
  onDateChange?: (dateKey: string) => void;
  // "HH:MM" 24-hour, when the time changes.
  onTimeChange?: (time: string) => void;
  initialDate?: Date | string | null;
  value?: string;
  time?: string;
  min?: string;
  max?: string;
  title?: string;
  mode?: 'date' | 'time';
  showTime?: boolean;
  showThemeToggle?: boolean;
  accent?: string;
  dark?: boolean;
}

// --- MAIN EXPORTED CALENDAR COMPONENT ---
export const AppleCalendarPicker = ({
  isOpen, onClose, onDateTimeSelect, onDateChange, onTimeChange, initialDate, value, time, min, max, title,
  mode = 'date', showTime = false, showThemeToggle = false, accent, dark: forceDark,
}: AppleCalendarPickerProps) => {
  const reduceMotion = useReducedMotion();
  const todayKey = toDateKey(new Date());
  const start = fromDateKey(value) || (initialDate ? (typeof initialDate === 'string' ? fromDateKey(initialDate) : initialDate) : null)
    || fromDateKey(min && min > todayKey ? min : max && max < todayKey ? max : todayKey) || new Date();
  const [currentYear, setCurrentYear] = useState(start.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(start.getMonth());
  const [selectedKey, setSelectedKey] = useState(value || '');
  // The day the arrow keys are on.
  const [focusKey, setFocusKey] = useState(value || toDateKey(start));

  // Dropdown toggle state
  const [showDropdown, setShowDropdown] = useState(false);

  // Time states
  const initialTime = splitTime(time);
  const [hours, setHours] = useState(initialTime.hours);
  const [minutes, setMinutes] = useState(initialTime.minutes);
  const [ampm, setAmpm] = useState(initialTime.ampm);

  const site = useSiteColors(isOpen, accent, forceDark);
  const [isDark, setIsDark] = useState(site.dark);
  useEffect(() => { setIsDark(site.dark); }, [site.dark]);
  const toggleTheme = () => setIsDark(current => !current);

  // Opening again starts on the chosen day (or the nearest allowed month).
  const lastOpen = useRef(false);
  useEffect(() => {
    if (isOpen && !lastOpen.current) {
      setCurrentYear(start.getFullYear());
      setCurrentMonth(start.getMonth());
      setSelectedKey(value || '');
      setFocusKey(value || toDateKey(start));
      setShowDropdown(false);
      const t = splitTime(time);
      setHours(t.hours); setMinutes(t.minutes); setAmpm(t.ampm);
    }
    lastOpen.current = isOpen;
    // Only when it opens: later changes to value are made by this picker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, onClose]);
  // Keyboard focus goes to the chosen day (or today) when the picker opens.
  useEffect(() => {
    if (!isOpen || mode === 'time') return;
    const timer = setTimeout(() => {
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focusKey}"]`)?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [isOpen, currentMonth, currentYear]); // eslint-disable-line react-hooks/exhaustive-deps

  const outOfRange = (key: string) => Boolean((min && key < min) || (max && key > max));
  const canPrev = useMemo(() => !min || toDateKey(new Date(currentYear, currentMonth, 0)) >= min, [min, currentYear, currentMonth]);
  const canNext = useMemo(() => !max || toDateKey(new Date(currentYear, currentMonth + 1, 1)) <= max, [max, currentYear, currentMonth]);

  if (typeof document === 'undefined') return null;

  const daysInMonth = getDaysInMonth(currentYear, currentMonth);
  const firstDayIndex = getFirstDayOfMonth(currentYear, currentMonth);
  const rows = Math.ceil((firstDayIndex + daysInMonth) / 7);

  const prevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear(currentYear - 1);
    } else {
      setCurrentMonth(currentMonth - 1);
    }
  };

  const nextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear(currentYear + 1);
    } else {
      setCurrentMonth(currentMonth + 1);
    }
  };

  const triggerSelect = (dateKey: string, hh: string, mm: string, ampmVal: string) => {
    const date = fromDateKey(dateKey);
    if (onDateTimeSelect && date) {
      onDateTimeSelect({
        date,
        time: `${hh.padStart(2, '0')}:${mm.padStart(2, '0')} ${ampmVal}`
      });
    }
  };

  const handleSelectDay = (dateKey: string) => {
    if (outOfRange(dateKey)) return;
    setSelectedKey(dateKey);
    setFocusKey(dateKey);
    triggerSelect(dateKey, hours, minutes, ampm);
    onDateChange?.(dateKey);
    if (!showTime) onClose();
  };

  const timeChanged = (hh: string, mm: string, ap: string) => {
    if (selectedKey) triggerSelect(selectedKey, hh, mm, ap);
    const joined = joinTime(hh, mm, ap);
    if (joined) onTimeChange?.(joined);
  };

  const handleHourChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value.replace(/\D/g, "");
    if (val.length > 2) val = val.slice(0, 2);
    const num = parseInt(val);
    if (num > 12) val = "12";
    setHours(val);
    timeChanged(val, minutes, ampm);
  };

  const handleMinuteChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value.replace(/\D/g, "");
    if (val.length > 2) val = val.slice(0, 2);
    const num = parseInt(val);
    if (num > 59) val = "59";
    setMinutes(val);
    timeChanged(hours, val, ampm);
  };

  const handleAmpmChange = (newAmpm: string) => {
    setAmpm(newAmpm);
    timeChanged(hours, minutes, newAmpm);
  };

  // Arrow keys move through the days (and across months).
  const onGridKey = (event: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!step) return;
    event.preventDefault();
    const from = fromDateKey(focusKey) || new Date(currentYear, currentMonth, 1);
    const next = new Date(from.getFullYear(), from.getMonth(), from.getDate() + step);
    const key = toDateKey(next);
    setFocusKey(key);
    if (next.getMonth() !== currentMonth || next.getFullYear() !== currentYear) {
      setCurrentYear(next.getFullYear());
      setCurrentMonth(next.getMonth());
    } else {
      setTimeout(() => gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${key}"]`)?.focus(), 0);
    }
  };

  const A = site.accent;
  const ON_A = site.onAccent;
  const card = isDark ? '#1C1C1E' : '#ffffff';
  const text = isDark ? '#ffffff' : '#000000';
  const muted = isDark ? '#8e8e93' : '#9ca3af';
  const field = isDark ? '#2C2C2E' : '#E3E3E8';
  const hover = isDark ? 'hover:bg-white/10' : 'hover:bg-black/5';

  // Render calendar grid days
  const renderDays = () => {
    const days = [];
    // Blank cells for alignment
    for (let i = 0; i < firstDayIndex; i++) {
      days.push(<div key={`empty-${i}`} className="w-9 h-9" />);
    }
    // Month days
    for (let day = 1; day <= daysInMonth; day++) {
      const key = toDateKey(new Date(currentYear, currentMonth, day));
      const isSelected = key === selectedKey;
      const isToday = key === todayKey;
      const disabled = outOfRange(key);
      days.push(
        <button
          type="button"
          key={key}
          data-day={key}
          disabled={disabled}
          tabIndex={key === focusKey ? 0 : -1}
          aria-pressed={isSelected}
          aria-current={isToday ? 'date' : undefined}
          aria-label={new Date(currentYear, currentMonth, day).toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
          onClick={() => handleSelectDay(key)}
          className={`w-9 h-9 text-[15px] font-medium rounded-full flex items-center justify-center transition-all focus:outline-none focus-visible:ring-2 relative ${
            isSelected
              ? 'font-semibold shadow-md scale-105 z-10'
              : disabled ? 'cursor-not-allowed' : hover
          }`}
          style={isSelected
            ? { background: A, color: ON_A }
            : { color: disabled ? muted : isToday ? A : text, opacity: disabled ? 0.35 : 1, fontWeight: isToday ? 700 : undefined, boxShadow: isToday ? `inset 0 0 0 1.5px ${A}` : undefined }}
        >
          {day}
        </button>
      );
    }
    return days;
  };

  const timeRow = (
    <div className={`${mode === 'time' ? '' : 'border-t pt-4'} flex items-center justify-between`} style={{ borderColor: isDark ? 'rgba(255,255,255,0.06)' : '#f3f4f6' }}>
      <span className="text-[17px] font-semibold" style={{ color: text }}>Time</span>

      <div className="flex items-center gap-2">
        {/* Time Inputs Wrapper */}
        <div className="flex items-center px-2 py-1 rounded-[8px] text-[17px] font-medium transition-colors duration-300" style={{ background: field, color: text }}>
          <input
            type="text"
            inputMode="numeric"
            aria-label="Hours"
            value={hours}
            onChange={handleHourChange}
            placeholder="00"
            className="w-6 bg-transparent text-center focus:outline-none font-semibold"
            style={{ color: text }}
          />
          <span className="opacity-70">:</span>
          <input
            type="text"
            inputMode="numeric"
            aria-label="Minutes"
            value={minutes}
            onChange={handleMinuteChange}
            placeholder="00"
            className="w-6 bg-transparent text-center focus:outline-none font-semibold"
            style={{ color: text }}
          />
        </div>

        {/* AM/PM Segmented Control */}
        <div className="flex p-[2px] rounded-[8px] text-[13px] font-semibold transition-colors duration-300" role="group" aria-label="AM or PM" style={{ background: field, color: text }}>
          {['AM', 'PM'].map(option => (
            <button
              type="button"
              key={option}
              aria-pressed={ampm === option}
              onClick={() => handleAmpmChange(option)}
              className={`px-2.5 py-1 rounded-[6px] transition-all focus:outline-none ${ampm === option ? 'shadow-sm' : 'opacity-60 hover:opacity-100'}`}
              style={ampm === option ? { background: isDark ? '#505054' : '#fff', color: text } : undefined}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="apple-calendar-picker"
          className="fixed inset-0 z-[1400] flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          <div className="absolute inset-0 bg-black/20" onClick={onClose} />

          {/* Modal Card wrapper */}
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title || (mode === 'time' ? 'Choose a time' : 'Choose a date')}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
            transition={{ type: 'spring', stiffness: 520, damping: 34 }}
            className="relative w-[310px] max-w-full border rounded-[24px] shadow-2xl overflow-hidden p-[18px] transition-colors duration-300"
            style={{ background: card, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)', fontFamily: 'inherit' }}
          >
            {title && <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: muted }}>{title}</div>}

            {mode === 'time' ? (
              <>
                {timeRow}
                <div className="mt-4 flex justify-end">
                  <button type="button" onClick={onClose} className="px-4 py-1.5 rounded-full text-[14px] font-semibold shadow-sm" style={{ background: A, color: ON_A }}>Done</button>
                </div>
              </>
            ) : (
            <>
            {/* Header */}
            <div className="flex items-center justify-between mb-4">
              {/* Month/Year selector dropdown button */}
              <button
                type="button"
                aria-expanded={showDropdown}
                onClick={() => setShowDropdown(!showDropdown)}
                className="flex items-center gap-1 text-[17px] font-semibold hover:opacity-75 transition-opacity focus:outline-none"
                style={{ color: text }}
              >
                <span>{MONTH_NAMES[currentMonth]} {currentYear}</span>
                <div className={`transition-transform duration-200 ${showDropdown ? 'rotate-180' : 'rotate-0'}`} style={{ color: A }}>
                  <DropdownArrowIcon />
                </div>
              </button>

              {/* Month Navigations & Theme Toggle */}
              <div className="flex items-center gap-2">
                {showThemeToggle && (
                  <button type="button" onClick={toggleTheme} aria-label={isDark ? 'Light mode' : 'Dark mode'} className={`p-1.5 rounded-full ${hover} transition-colors focus:outline-none mr-2`} style={{ color: A }}>
                    {isDark ? <SunIcon /> : <MoonIcon />}
                  </button>
                )}

                {/* Navigation Chevron buttons */}
                <button type="button" onClick={prevMonth} disabled={!canPrev} aria-label="Previous month" className={`p-1.5 ${hover} rounded-full transition-colors focus:outline-none disabled:opacity-30 disabled:cursor-not-allowed`} style={{ color: A }}>
                  <ChevronLeftIcon />
                </button>
                <button type="button" onClick={nextMonth} disabled={!canNext} aria-label="Next month" className={`p-1.5 ${hover} rounded-full transition-colors focus:outline-none disabled:opacity-30 disabled:cursor-not-allowed`} style={{ color: A }}>
                  <ChevronRightIcon />
                </button>
              </div>
            </div>

            {/* Weekdays indicator headers */}
            <div className="grid grid-cols-7 gap-y-1 mb-2 text-center" aria-hidden="true">
              {WEEKDAYS.map((day) => (
                <div key={day} className="text-[10px] font-bold tracking-wider" style={{ color: muted }}>
                  {day}
                </div>
              ))}
            </div>

            {/* Days Grid & Dropdown Container */}
            <div className="relative mb-4" style={{ height: rows * 40 - 4 }}>
              {/* Days Grid */}
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={`${currentYear}-${currentMonth}`}
                  ref={gridRef}
                  onKeyDown={onGridKey}
                  initial={reduceMotion ? false : { opacity: 0, filter: 'blur(4px)' }}
                  animate={{ opacity: 1, filter: 'blur(0px)' }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="grid grid-cols-7 gap-y-1 justify-items-center absolute w-full z-10"
                >
                  {renderDays()}
                </motion.div>
              </AnimatePresence>

              {/* Month/Year Selection Dropdown Overlay */}
              {showDropdown && (
                <div className="absolute inset-0 z-30 flex flex-col p-3 rounded-[18px] backdrop-blur-md transition-all duration-200" style={{ background: isDark ? 'rgba(28,28,30,0.97)' : 'rgba(255,255,255,0.97)', minHeight: 196 }}>
                  {/* Year Selector Header */}
                  <div className="flex items-center justify-between mb-3 border-b pb-2" style={{ borderColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' }}>
                    <button type="button" aria-label="Previous year" onClick={() => setCurrentYear(y => y - 1)} className={`p-1.5 ${hover} rounded-full transition-colors`} style={{ color: A }}>
                      <ChevronLeftIcon />
                    </button>
                    <span className="font-bold text-[16px]" style={{ color: text }}>{currentYear}</span>
                    <button type="button" aria-label="Next year" onClick={() => setCurrentYear(y => y + 1)} className={`p-1.5 ${hover} rounded-full transition-colors`} style={{ color: A }}>
                      <ChevronRightIcon />
                    </button>
                  </div>

                  {/* Month Selection Grid */}
                  <div className="grid grid-cols-3 gap-1.5 flex-1 overflow-y-auto">
                    {MONTH_NAMES.map((m, idx) => {
                      const isSelected = idx === currentMonth;
                      return (
                        <button
                          type="button"
                          key={m}
                          onClick={() => {
                            setCurrentMonth(idx);
                            setShowDropdown(false);
                          }}
                          className={`py-1.5 rounded-lg text-xs font-bold transition-all ${isSelected ? 'shadow-sm' : hover}`}
                          style={isSelected ? { background: A, color: ON_A } : { color: text }}
                        >
                          {m.slice(0, 3)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom row: Time (when asked), or Today / Done */}
            {showTime ? timeRow : (
              <div className="border-t pt-3 flex items-center justify-between" style={{ borderColor: isDark ? 'rgba(255,255,255,0.06)' : '#f3f4f6' }}>
                <button type="button" disabled={outOfRange(todayKey)} onClick={() => handleSelectDay(todayKey)}
                  className={`px-2 py-1 rounded-md text-[14px] font-semibold ${hover} disabled:opacity-30 disabled:cursor-not-allowed`} style={{ color: A }}>
                  Today
                </button>
                <button type="button" onClick={onClose} className={`px-2 py-1 rounded-md text-[14px] font-medium ${hover}`} style={{ color: muted }}>
                  Cancel
                </button>
              </div>
            )}
            {showTime && (
              <div className="mt-3 flex justify-end">
                <button type="button" onClick={onClose} className="px-4 py-1.5 rounded-full text-[14px] font-semibold shadow-sm" style={{ background: A, color: ON_A }}>Done</button>
              </div>
            )}
            </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

// The original export name, so the component's demo still works.
export const Component = AppleCalendarPicker;
