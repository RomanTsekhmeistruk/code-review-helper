import type { IntentSource } from "@devdigest/shared";

export type ConfidenceLevel = "high" | "medium" | "low";

export function confidenceLevel(c: number): ConfidenceLevel {
  if (c >= 0.75) return "high";
  if (c >= 0.5) return "medium";
  return "low";
}

/** Short "kind: ref · status" label for one source. */
export function sourceLabel(src: IntentSource): string {
  return `${src.kind}: ${src.ref} · ${src.status}`;
}
