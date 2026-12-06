import { useIsPresent } from "motion/react";
import type { CSSProperties, ReactNode } from "react";

// Wraps something that animates out (inside <AnimatePresence>). While it is
// leaving it stops taking clicks and is hidden from screen readers, so the
// page underneath can be used straight away instead of when the animation
// ends. Spread `gate` onto the element(s) that should let go.
export interface PresenceGateProps {
  children: (state: {
    present: boolean;
    gate: { style: CSSProperties; "aria-hidden"?: true };
  }) => ReactNode;
}

export function PresenceGate({ children }: PresenceGateProps) {
  const present = useIsPresent();
  return (
    <>
      {children({
        present,
        gate: present
          ? { style: { pointerEvents: "auto" } }
          : { style: { pointerEvents: "none" }, "aria-hidden": true },
      })}
    </>
  );
}

export default PresenceGate;
