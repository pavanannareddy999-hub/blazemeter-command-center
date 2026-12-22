import { useState } from "react";
import { useQuality } from "../hooks";
import { useStore } from "../store";

export default function QualityBanner() {
  const { data } = useQuality();
  const area = useStore((s) => s.filters.area);
  const [hidden, setHidden] = useState(false);
  // each message belongs to one area (or to all): show only what concerns the area being looked at
  const issues = (data?.issues ?? []).filter((i) => !i.area || i.area === area || (i.area === "runs" && (area === "performance" || area === "functional")));
  if (!data || hidden || !issues.length) return null;
  const color = { error: "var(--crit)", warn: "var(--warn)", info: "var(--text2)" } as const;
  return (
    <div className="banner no-print" role="status">
      <div style={{ flex: 1 }}>
        <b>Data quality</b>
        {issues.map((i, n) => <div key={n} style={{ color: color[i.level] }}>{i.level === "error" ? "✕" : i.level === "warn" ? "▲" : "●"} {i.text}</div>)}
      </div>
      <button className="tv" onClick={() => setHidden(true)}>Dismiss</button>
    </div>
  );
}
