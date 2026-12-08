// Split-screen "scroll adventure": a photo on one half and words on the
// other; each step slides the halves in from opposite directions.
//
// Changes for this project: the original listened to the mouse wheel on the
// whole window, so a page using it could never scroll past it. Here the
// section is pinned (sticky) while you scroll through it and the page then
// carries on normally; the current step follows the scroll position. Pages
// come in as a prop; on phones the halves stack (photo on top, words below).
// Relative imports (no "@/" alias).
import React, { useEffect, useRef, useState } from 'react';

export type ScrollPageContent = { kicker?: string; heading: string; description: React.ReactNode };
export type ScrollPage = {
  leftBgImage?: string | null;
  rightBgImage?: string | null;
  leftContent?: ScrollPageContent | null;
  rightContent?: ScrollPageContent | null;
};

const DEMO_PAGES: ScrollPage[] = [
  { leftBgImage: 'https://cdn.21st.dev/assets/mirror/61/613a42eb36512dc37300559cd2d406d520a07d25957411c9ea3980e558c48860.jpg', rightContent: { heading: 'Welcome Aboard!', description: 'Hold on to your mouse, things are about to get wild!' } },
  { rightBgImage: 'https://cdn.21st.dev/assets/mirror/7b/7bdf2cc1df8a36ce6afa2f8673415f851099b85864bbe4fd7d10c399c16dfdae.jpg', leftContent: { heading: 'Page 2', description: 'Keep scrolling.' } },
  { leftBgImage: 'https://cdn.21st.dev/assets/mirror/8a/8ad69bd75f2a1d9a7470d7b9a3f66a74e9b8e1ed534dbb8866ff52cf5afc8ed0.jpg', rightContent: { heading: 'Page 3', description: 'The midpoint.' } },
];

type Props = {
  pages?: ScrollPage[];
  /** Background behind the text halves. */
  panelClassName?: string;
  /** Height of a fixed header to keep clear of, in px. */
  topOffset?: number;
  label?: string;
};

function Half({ image, content, panelClassName, side, active, stacked }: {
  image?: string | null; content?: ScrollPageContent | null; panelClassName: string; side: 'left' | 'right'; active: boolean; stacked: boolean;
}) {
  // Left half rises from below, right half drops from above (on phones the
  // top half comes from the left and the bottom half from the right).
  const off = stacked ? (side === 'left' ? 'translateX(-100%)' : 'translateX(100%)') : (side === 'left' ? 'translateY(100%)' : 'translateY(-100%)');
  const position = stacked
    ? (side === 'left' ? 'left-0 top-0 h-1/2 w-full' : 'left-0 top-1/2 h-1/2 w-full')
    : (side === 'left' ? 'left-0 top-0 h-full w-1/2' : 'left-1/2 top-0 h-full w-1/2');
  return (
    <div className={`absolute ${position} transition-transform duration-[1000ms] ease-[cubic-bezier(.65,0,.35,1)] motion-reduce:transition-none`}
      style={{ transform: active ? 'translate(0, 0)' : off }} aria-hidden={!active}>
      <div className={`h-full w-full bg-cover bg-center bg-no-repeat ${image ? '' : panelClassName}`}
        style={{ backgroundImage: image ? `url(${image})` : undefined }}>
        {content && (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            {content.kicker && <div className="mb-4 text-[11px] uppercase tracking-[0.24em] opacity-70">{content.kicker}</div>}
            <h2 className="mb-5 text-[clamp(24px,3vw,40px)] uppercase tracking-[0.08em]">{content.heading}</h2>
            <div className="max-w-md text-[15px] font-light leading-7 opacity-85 sm:text-base">{content.description}</div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ScrollAdventure({ pages = DEMO_PAGES, panelClassName = 'bg-black text-white', topOffset = 0, label = 'Highlights' }: Props) {
  const [currentPage, setCurrentPage] = useState(1);
  const [stacked, setStacked] = useState(false);
  const wrap = useRef<HTMLElement | null>(null);
  const numOfPages = pages.length;

  // Which step to show: how far the pinned section has been scrolled through.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = wrap.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const travel = rect.height - (window.innerHeight - topOffset);
      const progress = travel > 0 ? Math.min(1, Math.max(0, (topOffset - rect.top) / travel)) : 0;
      setCurrentPage(Math.min(numOfPages, Math.floor(progress * numOfPages) + 1));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    const onResize = () => { setStacked(window.innerWidth < 640); onScroll(); };
    onResize();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [numOfPages, topOffset]);

  return (
    <section ref={wrap} aria-label={label} className="relative" style={{ height: `${numOfPages * 100}vh` }}>
      <div className="sticky overflow-hidden bg-black" style={{ top: topOffset, height: `calc(100vh - ${topOffset}px)` }}>
        {pages.map((page, i) => {
          const isActive = currentPage === i + 1;
          return (
            <div key={i} className="absolute inset-0">
              <Half side="left" image={page.leftBgImage} content={page.leftContent} panelClassName={panelClassName} active={isActive} stacked={stacked} />
              <Half side="right" image={page.rightBgImage} content={page.rightContent} panelClassName={panelClassName} active={isActive} stacked={stacked} />
            </div>
          );
        })}
        {/* Step dots */}
        <div className="pointer-events-none absolute bottom-6 left-1/2 z-10 flex -translate-x-1/2 gap-2" aria-hidden="true">
          {pages.map((_, i) => (
            <span key={i} className={`h-1.5 rounded-full bg-white transition-all duration-500 ${currentPage === i + 1 ? 'w-6 opacity-100' : 'w-1.5 opacity-50'}`} />
          ))}
        </div>
        <p className="sr-only" aria-live="polite">Step {currentPage} of {numOfPages}</p>
      </div>
    </section>
  );
}
