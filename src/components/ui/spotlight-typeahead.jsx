import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Search } from 'lucide-react';

// A search box with matches that appear as you type, in the same style as
// the portal's Spotlight search (apple-spotlight.tsx): a rounded field whose
// hint text slides and blurs between examples, and matches that fade in one
// after another. Arrow keys move through the matches; Enter picks one.
//
// results: [{ key, title, detail, meta }]. colors: the page's theme colors.
export default function SpotlightTypeahead({
  id, label, value, onChange, results = [], onPick, hints = ['Search'], emptyText = '', colors = {},
}) {
  const { TEXT = '#111', MUTED = '#6b7280', CARD = '#fff', CARD2 = '#f5f5f4', BORDER = '#e5e7eb', ACCENT = '#9cb56f' } = colors;
  const reduceMotion = useReducedMotion();
  const [hintIndex, setHintIndex] = useState(0);
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);

  // The hint changes every 2.4 s while the box is empty.
  useEffect(() => {
    if (value || hints.length < 2 || reduceMotion) return undefined;
    const timer = setInterval(() => setHintIndex(index => (index + 1) % hints.length), 2400);
    return () => clearInterval(timer);
  }, [value, hints.length, reduceMotion]);
  useEffect(() => { setActive(-1); }, [value, results.length]);

  const onKeyDown = event => {
    if (!results.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(current => (current < 0 ? (step > 0 ? 0 : results.length - 1) : (current + step + results.length) % results.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      onPick(results[Math.max(0, active)]);
    } else if (event.key === 'Escape') {
      onChange('');
    }
  };

  const open = value.trim().length >= 2 && (results.length > 0 || emptyText);
  const listId = `${id}-results`;
  const spring = { type: 'spring', stiffness: 500, damping: 40 };

  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label htmlFor={id} style={{ fontSize: 11, fontWeight: 600, color: MUTED, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</label>
      <motion.div layout transition={spring}
        style={{
          borderRadius: 22, border: `1px solid ${focused ? ACCENT : BORDER}`, background: CARD, overflow: 'hidden',
          boxShadow: focused ? `0 10px 30px rgba(0,0,0,0.10), 0 0 0 3px ${ACCENT}33` : '0 1px 2px rgba(0,0,0,0.05)',
          transition: 'border-color .2s, box-shadow .2s',
        }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', height: 46 }}>
          <motion.span animate={{ scale: focused ? 1.08 : 1, color: focused ? TEXT : MUTED }} transition={spring} style={{ display: 'grid' }}>
            <Search size={18} strokeWidth={1.8} aria-hidden="true" />
          </motion.span>
          <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
            {!value && (
              <div aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', pointerEvents: 'none', overflow: 'hidden' }}>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span key={hints[hintIndex]}
                    initial={reduceMotion ? false : { opacity: 0, y: 10, filter: 'blur(5px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -10, filter: 'blur(5px)' }}
                    transition={{ duration: 0.25, ease: 'easeOut' }}
                    style={{ color: MUTED, fontSize: 14, whiteSpace: 'nowrap' }}>
                    {hints[hintIndex]}
                  </motion.span>
                </AnimatePresence>
              </div>
            )}
            <input id={id} type="search" value={value} autoComplete="off" spellCheck={false}
              role="combobox" aria-expanded={Boolean(open)} aria-controls={listId} aria-autocomplete="list"
              aria-activedescendant={active >= 0 && results[active] ? `${listId}-${active}` : undefined}
              onChange={event => onChange(event.target.value)} onKeyDown={onKeyDown}
              onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              style={{ width: '100%', border: 0, outline: 'none', background: 'transparent', color: TEXT, fontSize: 14, fontFamily: 'inherit', padding: 0 }} />
          </div>
        </div>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div key="results" id={listId} role="listbox" aria-label={label}
              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.25, ease: [0.32, 0.72, 0, 1] }}
              style={{ borderTop: `1px solid ${BORDER}`, background: CARD2, overflow: 'hidden' }}>
              <div style={{ padding: 6, display: 'grid', gap: 2, maxHeight: 280, overflowY: 'auto' }}>
                {results.map((item, index) => (
                  <motion.button key={item.key} id={`${listId}-${index}`} type="button" role="option" aria-selected={index === active}
                    onMouseEnter={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => onPick(item)}
                    initial={reduceMotion ? false : { opacity: 0, y: 6, filter: 'blur(4px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    transition={{ delay: Math.min(index, 6) * 0.04, duration: 0.2, ease: 'easeOut' }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', border: 0, cursor: 'pointer',
                      borderRadius: 14, padding: '8px 10px', fontFamily: 'inherit', color: TEXT,
                      background: index === active ? CARD : 'transparent',
                      boxShadow: index === active ? '0 4px 14px rgba(0,0,0,0.08)' : 'none',
                      transition: 'background .15s, box-shadow .15s',
                    }}>
                    <span aria-hidden="true" style={{ flex: '0 0 auto', width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', background: `${ACCENT}33`, color: TEXT, fontSize: 12, fontWeight: 700 }}>
                      {String(item.title || '?').trim().charAt(0).toUpperCase()}
                    </span>
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span style={{ display: 'block', fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</span>
                      {item.detail && <span style={{ display: 'block', fontSize: 11, color: MUTED, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.detail}</span>}
                    </span>
                    {item.meta && <span style={{ flex: '0 0 auto', fontSize: 10.5, color: MUTED }}>{item.meta}</span>}
                    <motion.i className="ti ti-chevron-right" aria-hidden="true" animate={{ opacity: index === active ? 1 : 0, x: index === active ? 0 : -4 }} style={{ color: MUTED }} />
                  </motion.button>
                ))}
                {!results.length && emptyText && (
                  <motion.div role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ padding: '8px 10px', fontSize: 12, color: MUTED }}>{emptyText}</motion.div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
