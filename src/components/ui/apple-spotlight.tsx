'use client';

// Apple-style Spotlight search (from the apple-spotlight component).
// Changes for this project:
// - relative imports (the project has no "@/" alias);
// - shortcuts and results come from the caller and open pages inside the
//   app (onSelect) instead of fixed demo links in a new tab;
// - controlled search text, a status line (loading / no results), keyboard
//   use (arrows, Enter, Esc), a dimmed backdrop, and shortcuts also shown on
//   touch screens, where there is no hover;
// - the "blob" SVG filter has a unique id so it can't clash with other SVGs.

import { cn } from '../../lib/utils';

import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight, Search } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

export interface SpotlightShortcut {
  label: string;
  icon: React.ReactNode;
  link?: string;
  onSelect?: () => void;
}

export interface SpotlightResult {
  id?: string;
  icon: React.ReactNode;
  label: string;
  description: string;
  link?: string;
  onSelect?: () => void;
}

const FILTER_ID = 'lk-spotlight-blob';

const SVGFilter = () => {
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
      <filter id={FILTER_ID}>
        <feGaussianBlur stdDeviation="10" in="SourceGraphic" />
        <feColorMatrix
          values="
      1 0 0 0 0
      0 1 0 0 0
      0 0 1 0 0
      0 0 0 18 -9
    "
          result="blob"
        />
        <feBlend in="SourceGraphic" in2="blob" />
      </filter>
    </svg>
  );
};

// Opens a shortcut or result: inside the app when it has onSelect.
const activate = (item: { link?: string; onSelect?: () => void }, event?: React.MouseEvent) => {
  if (!item.onSelect) return;
  if (event && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey)) return;
  event?.preventDefault();
  item.onSelect();
};

interface ShortcutButtonProps {
  shortcut: SpotlightShortcut;
}

const ShortcutButton = ({ shortcut }: ShortcutButtonProps) => {
  return (
    <a href={shortcut.link || '#'} onClick={(event) => activate(shortcut, event)} aria-label={shortcut.label} title={shortcut.label}>
      <div className="rounded-full cursor-pointer hover:shadow-lg opacity-40 hover:opacity-100 focus-within:opacity-100 transition-[opacity,shadow] duration-200">
        <div className="size-16 aspect-square flex items-center justify-center">{shortcut.icon}</div>
      </div>
    </a>
  );
};

interface SpotlightPlaceholderProps {
  text: string;
  className?: string;
}

export const SpotlightPlaceholder = ({ text, className }: SpotlightPlaceholderProps) => {
  return (
    <motion.div
      layout
      className={cn('absolute inset-x-0 text-gray-500 flex items-center pointer-events-none z-10 overflow-hidden whitespace-nowrap', className)}
    >
      <AnimatePresence mode="popLayout">
        <motion.p
          layoutId={`placeholder-${text}`}
          key={`placeholder-${text}`}
          initial={{ opacity: 0, y: 10, filter: 'blur(5px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: -10, filter: 'blur(5px)' }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          style={{ margin: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {text}
        </motion.p>
      </AnimatePresence>
    </motion.div>
  );
};

interface SpotlightInputProps {
  placeholder: string;
  hidePlaceholder: boolean;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  placeholderClassName?: string;
  label: string;
}

const SpotlightInput = ({
  placeholder,
  hidePlaceholder,
  value,
  onChange,
  onKeyDown,
  placeholderClassName,
  label
}: SpotlightInputProps) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Focus the input when the component mounts
    inputRef.current?.focus();
  }, []);

  return (
    <div className="flex items-center w-full justify-start gap-2 px-6 h-16">
      <motion.div layoutId="search-icon">
        <Search />
      </motion.div>
      <div className="flex-1 relative text-xl sm:text-2xl">
        {!hidePlaceholder && (
          <SpotlightPlaceholder text={placeholder} className={placeholderClassName} />
        )}

        <motion.input
          ref={inputRef}
          layout="position"
          type="text"
          value={value}
          aria-label={label}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          className="w-full bg-transparent outline-none ring-none text-black"
        />
      </div>
    </div>
  );
};

interface SearchResultCardProps extends SpotlightResult {
  isLast: boolean;
  isActive: boolean;
}

const SearchResultCard = ({ icon, label, description, link, onSelect, isLast, isActive }: SearchResultCardProps) => {
  return (
    <a href={link || '#'} onClick={(event) => activate({ link, onSelect }, event)} className="block overflow-hidden w-full group/card no-underline">
      <div
        className={cn(
          'flex items-center text-black justify-start hover:bg-white gap-3 py-2 px-2 rounded-xl hover:shadow-md w-full',
          isActive && 'bg-white shadow-md',
          isLast && 'rounded-b-3xl'
        )}
      >
        <div className="size-8 shrink-0 [&_svg]:stroke-[1.5] [&_svg]:size-6 aspect-square flex items-center justify-center">
          {icon}
        </div>
        <div className="flex min-w-0 flex-col">
          <p className="m-0 truncate font-medium">{label}</p>
          <p className="m-0 truncate text-xs opacity-50">{description}</p>
        </div>
        <div className={cn('flex-1 flex items-center justify-end opacity-0 group-hover/card:opacity-100 transition-opacity duration-200', isActive && 'opacity-100')}>
          <ChevronRight className="size-6" />
        </div>
      </div>
    </a>
  );
};

interface SearchResultsContainerProps {
  searchResults: SpotlightResult[];
  activeIndex: number | null;
  onHover: (index: number | null) => void;
  status?: string;
}

const SearchResultsContainer = ({ searchResults, activeIndex, onHover, status }: SearchResultsContainerProps) => {
  return (
    <motion.div
      layout
      onMouseLeave={() => onHover(null)}
      className="px-2 border-t flex flex-col bg-neutral-100 max-h-96 overflow-y-auto w-full py-2"
      role="listbox"
      aria-label="Search results"
    >
      {searchResults.map((result, index) => {
        return (
          <motion.div
            key={result.id || `search-result-${index}`}
            onMouseEnter={() => onHover(index)}
            role="option"
            aria-selected={activeIndex === index}
            initial={{ opacity: 0, y: 6, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0 }}
            transition={{
              delay: Math.min(index, 8) * 0.04,
              duration: 0.2,
              ease: 'easeOut'
            }}
          >
            <SearchResultCard
              {...result}
              isActive={activeIndex === index}
              isLast={index === searchResults.length - 1}
            />
          </motion.div>
        );
      })}
      {status && (
        <motion.p
          role="status"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="m-0 px-3 py-2 text-sm text-neutral-500"
        >
          {status}
        </motion.p>
      )}
    </motion.div>
  );
};

interface AppleSpotlightProps {
  shortcuts?: SpotlightShortcut[];
  results?: SpotlightResult[];
  value?: string;
  onValueChange?: (value: string) => void;
  // Shown under the results, e.g. "Searching…" or "No matches".
  status?: string;
  placeholder?: string;
  isOpen?: boolean;
  handleClose?: () => void;
}

const AppleSpotlight = ({
  shortcuts = [],
  results = [],
  value,
  onValueChange,
  status,
  placeholder = 'Search',
  isOpen = true,
  handleClose = () => {}
}: AppleSpotlightProps) => {
  const [hovered, setHovered] = useState(false);
  const [hoveredSearchResult, setHoveredSearchResult] = useState<number | null>(null);
  const [hoveredShortcut, setHoveredShortcut] = useState<number | null>(null);
  const [ownValue, setOwnValue] = useState('');
  const searchValue = value ?? ownValue;
  // No hover on phones and tablets: show the shortcuts there all the time.
  const [touch] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(hover: none)').matches));

  const handleSearchValueChange = (next: string) => {
    if (value === undefined) setOwnValue(next);
    onValueChange?.(next);
    setHoveredSearchResult(null);
  };

  // Esc closes from anywhere while open.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') handleClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, handleClose]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!results.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHoveredSearchResult((current) => (current === null ? (step > 0 ? 0 : results.length - 1) : (current + step + results.length) % results.length));
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      activate(results[hoveredSearchResult ?? 0]);
    }
  };

  const showShortcuts = (hovered || touch) && !searchValue && shortcuts.length > 0;

  return (
    <AnimatePresence mode="wait">
      {isOpen && (
        <motion.div
          initial={{
            opacity: 0,
            filter: `blur(20px) url(#${FILTER_ID})`,
            scaleX: 1.3,
            scaleY: 1.1,
            y: -10
          }}
          animate={{
            opacity: 1,
            filter: `blur(0px) url(#${FILTER_ID})`,
            scaleX: 1,
            scaleY: 1,
            y: 0
          }}
          exit={{
            opacity: 0,
            filter: `blur(20px) url(#${FILTER_ID})`,
            scaleX: 1.3,
            scaleY: 1.1,
            y: 10
          }}
          transition={{
            stiffness: 550,
            damping: 50,
            type: 'spring'
          }}
          className="fixed inset-0 z-[1300] flex flex-col items-center justify-start px-4 pt-[14vh] bg-black/25 backdrop-blur-[2px]"
          onClick={handleClose}
          role="dialog"
          aria-modal="true"
          aria-label="Search"
        >
          <SVGFilter />

          <div
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => {
              setHovered(false);
              setHoveredShortcut(null);
            }}
            onClick={(e) => e.stopPropagation()}
            style={{ filter: `url(#${FILTER_ID})` }}
            className={cn(
              'w-full flex flex-wrap sm:flex-nowrap items-center justify-end gap-4 z-20 group',
              '[&>div]:bg-neutral-100 [&>div]:text-black [&>div]:rounded-full [&>div]:backdrop-blur-xl',
              '[&_svg]:size-7 [&_svg]:stroke-[1.4]',
              'max-w-3xl'
            )}
          >
            <AnimatePresence mode="popLayout">
              <motion.div
                layoutId="search-input-container"
                transition={{
                  layout: {
                    duration: 0.5,
                    type: 'spring',
                    bounce: 0.2
                  }
                }}
                style={{
                  borderRadius: '30px'
                }}
                className="h-full w-full flex flex-col items-center justify-start z-10 relative shadow-lg overflow-hidden border"
              >
                <SpotlightInput
                  label={placeholder}
                  placeholder={
                    hoveredShortcut !== null
                      ? shortcuts[hoveredShortcut].label
                      : hoveredSearchResult !== null && results[hoveredSearchResult]
                      ? results[hoveredSearchResult].label
                      : placeholder
                  }
                  placeholderClassName={
                    hoveredSearchResult !== null ? 'text-black bg-white' : 'text-gray-500'
                  }
                  hidePlaceholder={!(hoveredSearchResult !== null || !searchValue)}
                  value={searchValue}
                  onChange={handleSearchValueChange}
                  onKeyDown={onKeyDown}
                />

                {searchValue && (results.length > 0 || status) && (
                  <SearchResultsContainer
                    searchResults={results}
                    activeIndex={hoveredSearchResult}
                    onHover={setHoveredSearchResult}
                    status={status}
                  />
                )}
              </motion.div>
              {showShortcuts &&
                shortcuts.map((shortcut, index) => (
                  <motion.div
                    key={`shortcut-${shortcut.label}`}
                    onMouseEnter={() => setHoveredShortcut(index)}
                    onMouseLeave={() => setHoveredShortcut(null)}
                    layout
                    initial={{ scale: 0.7, x: -1 * (64 * (index + 1)) }}
                    animate={{ scale: 1, x: 0 }}
                    exit={{
                      scale: 0.7,
                      x:
                        1 *
                        (16 * (shortcuts.length - index - 1) + 64 * (shortcuts.length - index - 1))
                    }}
                    transition={{
                      duration: 0.8,
                      type: 'spring',
                      bounce: 0.2,
                      delay: index * 0.05
                    }}
                    className="rounded-full cursor-pointer shrink-0"
                  >
                    <ShortcutButton shortcut={shortcut} />
                  </motion.div>
                ))}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export { AppleSpotlight };
