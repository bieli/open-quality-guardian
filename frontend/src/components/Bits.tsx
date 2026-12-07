import type { CSSProperties } from "react";
import { concept, tooltipText } from "../concepts";

/** A status chip; with `group` it explains itself on hover ("statuses" for artifacts, "severities" for findings). */
export function StatusChip({ status, group }: { status: string; group?: "statuses" | "severities" | "stationStatuses" }) {
  const c = group && concept(group, status);
  return (
    <span className={`chip ${status}`} title={c ? tooltipText(c) : undefined}>
      {status.replaceAll("_", " ")}
    </span>
  );
}

export function QualityRing({ value, color }: { value: number; color?: string }) {
  return (
    <div className="ring" style={{ "--p": value, "--ring-color": color || undefined } as CSSProperties}>
      <strong>{Math.round(value)}</strong>
    </div>
  );
}
