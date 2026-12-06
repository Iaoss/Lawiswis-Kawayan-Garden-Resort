// Shared motion settings for the morphing modal.
// A quick start that settles softly (like iOS sheets).
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

// The panel's spring: used when it opens and when its height changes to fit
// a new view.
export const SPRING_PANEL = {
  type: "spring" as const,
  stiffness: 420,
  damping: 38,
  mass: 0.9,
};
