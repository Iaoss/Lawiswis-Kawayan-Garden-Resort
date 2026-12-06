import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Plus } from 'lucide-react';
import React, { useId, useRef, useState } from 'react';

import { cn } from '../../lib/utils';

// A round "+" button that spills out a row of round shortcut buttons, which
// stretch out of it like drops of liquid (the "blob" animation first used by
// the Spotlight search). Opens on hover, on tap, or when a key moves focus
// into it; closes when the pointer or focus leaves, or on Esc.
//
// actions: [{ label, icon, onSelect }]. The circles use the portal's accent
// colour (--accent), so they match light and dark mode.

export interface GooeyAction {
  label: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

interface GooeyActionsProps {
  actions: GooeyAction[];
  label?: string;
  size?: number;
  className?: string;
}

const GAP = 5;

export function GooeyActions({ actions, label = 'Quick actions', size = 36, className }: GooeyActionsProps) {
  const filterId = `lk-goo-${useId().replace(/:/g, '')}`;
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); setHovered(null); };
  const spring = reduceMotion ? { duration: 0 } : { type: 'spring' as const, bounce: 0.25, duration: 0.6 };
  const circle = 'grid shrink-0 place-items-center rounded-full bg-[var(--accent,#9cb56f)] text-[var(--accent-foreground,#10200d)] outline-none';

  return (
    <div
      ref={root}
      className={cn('relative', className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={close}
      onFocus={() => setOpen(true)}
      onBlur={(event) => { if (!root.current?.contains(event.relatedTarget as Node)) close(); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { close(); (event.target as HTMLElement).blur(); } }}
    >
      <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
        <filter id={filterId}>
          <feGaussianBlur stdDeviation="6" in="SourceGraphic" />
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -9" result="blob" />
          <feBlend in="SourceGraphic" in2="blob" />
        </filter>
      </svg>

      <div role="group" aria-label={label} className="flex items-center" style={{ gap: GAP, filter: `url(#${filterId})` }}>
        <motion.button
          type="button"
          aria-label={label}
          title={label}
          onClick={() => (open ? close() : setOpen(true))}
          whileTap={{ scale: 0.9 }}
          className={cn(circle, 'relative z-10 focus-visible:ring-2 focus-visible:ring-[var(--accent,#9cb56f)] focus-visible:ring-offset-2')}
          style={{ width: size, height: size }}
        >
          <motion.span animate={{ rotate: open ? 45 : 0 }} transition={spring} className="grid">
            <Plus size={Math.round(size * 0.5)} strokeWidth={2.2} aria-hidden="true" />
          </motion.span>
        </motion.button>

        <AnimatePresence>
          {open && actions.map((action, index) => (
            <motion.button
              key={action.label}
              type="button"
              aria-label={action.label}
              title={action.label}
              onClick={() => { close(); action.onSelect(); }}
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(index)}
              initial={{ x: -(size + GAP) * (index + 1), scale: 0.6 }}
              animate={{ x: 0, scale: 1 }}
              exit={{ x: -(size + GAP) * (index + 1), scale: 0.6 }}
              transition={{ ...spring, delay: reduceMotion ? 0 : index * 0.04 }}
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              className={cn(circle, 'focus-visible:ring-2 focus-visible:ring-[var(--accent,#9cb56f)] focus-visible:ring-offset-2 [&_svg]:h-[45%] [&_svg]:w-[45%]')}
              style={{ width: size, height: size }}
            >
              {action.icon}
            </motion.button>
          ))}
        </AnimatePresence>
      </div>

      {/* The name of the shortcut under the pointer. */}
      <div aria-hidden="true" className="pointer-events-none mt-1 h-4 overflow-hidden text-[10.5px] font-medium text-muted-foreground">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={open ? (hovered === null ? label : actions[hovered]?.label) : 'closed'}
            initial={{ opacity: 0, y: 6, filter: 'blur(3px)' }}
            animate={{ opacity: open ? 1 : 0, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -6, filter: 'blur(3px)' }}
            transition={{ duration: 0.18 }}
            className="block whitespace-nowrap"
          >
            {open ? (hovered === null ? label : actions[hovered]?.label) : ''}
          </motion.span>
        </AnimatePresence>
      </div>
    </div>
  );
}

export default GooeyActions;
