// Shared motion tokens. See /DESIGN.md (Motion).
export const EASE = [0.32, 0.72, 0, 1];

export const revealVariants = {
  hidden: { opacity: 0, y: 18 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.45, ease: EASE },
  },
};
