/** Shared motion timing tokens for Framer Motion components. */

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export const SPRING_SNAPPY = {
  type: "spring" as const,
  stiffness: 400,
  damping: 30,
};

export const SPRING_GENTLE = {
  type: "spring" as const,
  stiffness: 300,
  damping: 28,
};

export const TRANSITION_FAST = {
  duration: 0.16,
  ease: EASE_OUT,
};

export const TRANSITION_BASE = {
  duration: 0.22,
  ease: EASE_OUT,
};
