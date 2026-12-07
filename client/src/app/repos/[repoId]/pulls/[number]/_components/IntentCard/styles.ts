import type { CSSProperties } from "react";

export const s = {
  headerRow: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } satisfies CSSProperties,
  summary: {
    fontSize: 14,
    color: "var(--text-secondary)",
    lineHeight: 1.55,
    margin: "8px 0 0",
  } satisfies CSSProperties,
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
    gap: 16,
    marginTop: 16,
  } satisfies CSSProperties,
  blockTitle: {
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    color: "var(--text-muted)",
    marginBottom: 6,
  } satisfies CSSProperties,
  list: {
    margin: 0,
    paddingLeft: 18,
    fontSize: 13,
    color: "var(--text-secondary)",
    lineHeight: 1.5,
  } satisfies CSSProperties,
  none: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  warning: {
    marginTop: 16,
    padding: 12,
    borderRadius: 8,
    border: "1px solid var(--warn)",
    background: "var(--bg-hover)",
  } satisfies CSSProperties,
  sources: {
    marginTop: 16,
    fontSize: 12,
    color: "var(--text-muted)",
    fontFamily: "var(--font-mono, monospace)",
    display: "flex",
    flexWrap: "wrap",
    gap: "4px 12px",
  } satisfies CSSProperties,
  actions: { marginTop: 16, display: "flex", gap: 8, alignItems: "center" } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)" } satisfies CSSProperties,
} as const;
