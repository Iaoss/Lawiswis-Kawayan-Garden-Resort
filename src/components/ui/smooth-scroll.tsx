// Smooth scrolling (Lenis) with full-screen panels that stack: each panel
// sticks to the top and the next one slides up over it.
//
// Changes for this project: the panels come in as a prop (photo, title, text,
// link) instead of fixed demo text; scrollable boxes inside the page (menu,
// chat, dialogs) keep scrolling normally (allowNestedScroll); people who ask
// their device for less motion get normal scrolling. Relative imports (no
// "@/" alias).
import { ReactLenis } from 'lenis/react';
import React, { forwardRef } from 'react';

export type StackPanel = {
  image?: string;
  kicker?: string;
  title: React.ReactNode;
  text?: React.ReactNode;
  action?: { label: string; onClick: () => void };
  /** Text colour scheme: light text on a photo (default) or dark text on a plain panel. */
  tone?: 'light' | 'dark';
};

const DEMO_PANELS: StackPanel[] = [
  { title: <>I know exactly what you're<br />looking for. Scroll please 👇</> },
  { title: <>Here it is,<br />enjoy it!</>, tone: 'dark' },
  { title: <>Thanks for scrolling.<br />Now scroll up again ☝️</> },
];

const GRID = 'absolute inset-0 bg-[linear-gradient(to_right,#4f4f4f2e_1px,transparent_1px),linear-gradient(to_bottom,#4f4f4f2e_1px,transparent_1px)] bg-[size:54px_54px] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)]';

type Props = { panels?: StackPanel[]; className?: string; children?: React.ReactNode };

const prefersLessMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const Component = forwardRef<HTMLElement, Props>(({ panels = DEMO_PANELS, className = '', children }, ref) => {
  const content = (
    <section ref={ref} className={className}>
      {panels.map((panel, index) => {
        const dark = panel.tone === 'dark';
        return (
          <div key={index}
            className={`sticky top-0 grid h-screen w-full place-content-center overflow-hidden ${index > 0 ? 'rounded-t-2xl' : ''} ${dark ? 'bg-[#EFEDE4] text-[#1f201b]' : 'bg-slate-950 text-white'}`}
            style={{ zIndex: index + 1 }}>
            {panel.image ? (
              <>
                <img src={panel.image} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/35 to-black/60" />
              </>
            ) : <div className={GRID} />}
            <div className="relative mx-auto max-w-4xl px-8 text-center">
              {panel.kicker && <div className="mb-5 text-[11px] uppercase tracking-[0.28em] opacity-80">{panel.kicker}</div>}
              <h2 className="text-[clamp(28px,4.2vw,56px)] leading-[1.15] tracking-[0.06em]">{panel.title}</h2>
              {panel.text && <p className="mx-auto mt-6 max-w-xl text-[15px] font-light leading-7 opacity-90 sm:text-base">{panel.text}</p>}
              {panel.action && (
                <button type="button" onClick={panel.action.onClick}
                  className={`mt-9 border px-7 py-3.5 text-[12px] uppercase tracking-[0.18em] transition-colors ${dark ? 'border-[#1f201b] text-[#1f201b] hover:bg-[#1f201b] hover:text-white' : 'border-white text-white hover:bg-white hover:text-[#1f201b]'}`}>
                  {panel.action.label}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {children}
    </section>
  );
  if (prefersLessMotion()) return content;
  return (
    <ReactLenis root options={{ lerp: 0.1, allowNestedScroll: true }}>
      {content}
    </ReactLenis>
  );
});

Component.displayName = 'SmoothScroll';

export default Component;
