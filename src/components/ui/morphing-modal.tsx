import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { EASE_OUT, SPRING_PANEL } from "./morphing-modal-utils/ease.ts";
import { PresenceGate } from "./morphing-modal-utils/presence-gate.tsx";
import { cn } from "../../lib/utils";

// A small modal whose height morphs to fit each view: show a short list of
// options, and when one is tapped the same panel changes into that option's
// view. Used for "Manage booking" on My Bookings (client/pages/BookingHistory).
//
// Changes for this project: relative imports; the backdrop and the panel's
// positioning layer were missing from the copy we got and are rebuilt here;
// it is shown over the whole page (portal), closes with Esc, and moves focus
// into the panel when it opens.

export interface MorphingModalProps {
  /** Which view is currently shown. `null` closes the modal. */
  viewId: string | null;
  onClose: () => void;
  children: ReactNode;
  /** "bottom" anchors to the viewport bottom (mobile-like). "center" centers vertically. */
  placement?: "bottom" | "center";
  className?: string;
  /** Name read out by screen readers. */
  label?: string;
}

export function MorphingModal({
  viewId,
  onClose,
  children,
  placement = "bottom",
  className,
  label = "Options",
}: MorphingModalProps) {
  const open = viewId !== null;
  const reduce = useReducedMotion();
  const enterY = reduce ? 0 : placement === "bottom" ? 40 : 20;
  const enterScale = reduce ? 1 : 0.97;
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const returnTo = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    requestAnimationFrame(() => panelRef.current?.focus());
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
      returnTo?.focus?.();
    };
  }, [open]);

  if (typeof document === "undefined") return null;

  // While open the chrome is two fixed siblings: the backdrop (the dark
  // scrim, which closes the modal when tapped) and a layer inset from the
  // screen edges that places the panel. Both let go of clicks as soon as the
  // modal starts closing (PresenceGate).
  return createPortal(
    <AnimatePresence initial={false}>
      {open ? (
        <PresenceGate key="morphing-modal">
          {({ gate }) => (
            <>
              <motion.button
                type="button"
                aria-label="Close"
                tabIndex={-1}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                {...gate}
                onClick={onClose}
                className="fixed inset-0 z-[1300] cursor-default border-0 bg-black/40 p-0 backdrop-blur-[2px]"
              />
              <div
                className={cn(
                  "pointer-events-none fixed inset-4 z-[1301] flex justify-center",
                  placement === "bottom" ? "items-end pb-4" : "items-center",
                )}
              >
                <motion.div
                  ref={panelRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label={label}
                  tabIndex={-1}
                  layout
                  initial={{ opacity: 0, y: enterY, scale: enterScale }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: enterY, scale: enterScale }}
                  transition={{
                    ...SPRING_PANEL,
                    opacity: { duration: 0.2, ease: EASE_OUT },
                  }}
                  {...gate}
                  className={cn(
                    "relative w-full max-w-sm overflow-hidden rounded-3xl border border-border bg-background shadow-2xl outline-none will-change-transform",
                    className,
                  )}
                >
                  <motion.div layout="position" className="p-5">
                    <AnimatePresence mode="popLayout" initial={false}>
                      <motion.div
                        key={viewId}
                        initial={
                          reduce
                            ? { opacity: 0 }
                            : { opacity: 0, y: 8, filter: "blur(4px)" }
                        }
                        animate={
                          reduce
                            ? { opacity: 1, transition: { duration: 0.18, ease: EASE_OUT } }
                            : {
                                opacity: 1,
                                y: 0,
                                filter: "blur(0px)",
                                transition: { duration: 0.24, ease: EASE_OUT },
                              }
                        }
                        exit={
                          reduce
                            ? { opacity: 0, transition: { duration: 0.14, ease: EASE_OUT } }
                            : {
                                opacity: 0,
                                y: -8,
                                filter: "blur(4px)",
                                transition: { duration: 0.16, ease: EASE_OUT },
                              }
                        }
                      >
                        {children}
                      </motion.div>
                    </AnimatePresence>
                  </motion.div>
                </motion.div>
              </div>
            </>
          )}
        </PresenceGate>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

export default MorphingModal;
