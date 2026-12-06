import * as React from "react";

import { cn } from "../../../lib/utils";

// A pane of "liquid glass": a see-through layer that blurs and brightens what
// is behind it, with a light rim on its edges and a soft shadow under it.
// The look comes from the --glass-* colours in src/index.css, which change in
// dark mode.
//
// variant: "clear" lets more of the background through; "frosted" is milkier.
// tint: a colour laid over the glass (for example a brand colour for the
// guest's own messages). bezel: how wide, in pixels, the shine along the edge
// is.

type LiquidGlassProps = React.ComponentProps<"div"> & {
  variant?: "clear" | "frosted";
  tint?: string;
  bezel?: number;
};

const LiquidGlass = React.forwardRef<HTMLDivElement, LiquidGlassProps>(
  function LiquidGlass(
    { variant = "frosted", tint, bezel = 12, className, style, children, ...props },
    ref,
  ) {
    const frosted = variant === "frosted";
    return (
      <div
        ref={ref}
        data-variant={variant}
        className={cn("relative isolate", className)}
        style={{
          background:
            tint ||
            (frosted ? "var(--glass-tint-frosted)" : "var(--glass-tint)"),
          backdropFilter: `blur(${frosted ? 18 : 8}px) saturate(${frosted ? 1.6 : 1.8})`,
          WebkitBackdropFilter: `blur(${frosted ? 18 : 8}px) saturate(${frosted ? 1.6 : 1.8})`,
          boxShadow: "var(--glass-rim), var(--glass-shadow)",
          ...style,
        }}
        {...props}
      >
        {/* The shine along the top edge. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[inherit]"
          style={{
            background: `linear-gradient(180deg, var(--glass-highlight) 0, transparent ${bezel * 2}px)`,
            opacity: tint ? 0.35 : 0.6,
            zIndex: -1,
          }}
        />
        {children}
      </div>
    );
  },
);

export { LiquidGlass, type LiquidGlassProps };
export default LiquidGlass;
