import type { ConfidenceLevel } from "./helpers";

export const CONFIDENCE_COLOR: Record<ConfidenceLevel, { c: string; bg: string }> = {
  high: { c: "var(--ok)", bg: "var(--bg-hover)" },
  medium: { c: "var(--warn)", bg: "var(--bg-hover)" },
  low: { c: "var(--crit)", bg: "var(--bg-hover)" },
};
