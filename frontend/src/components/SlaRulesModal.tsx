import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useOptions, useSlaRules } from "../hooks";
import { useStore } from "../store";
import { SLA_METRICS } from "./SlaPopover";

type Cell = { value: string; off: boolean };
const blank = (): Record<string, Cell> => Object.fromEntries(SLA_METRICS.map((m) => [m.key, { value: "", off: false }]));

/** Per-test and per-tag SLA limits. A test rule beats a tag rule, which beats the global rule in the SLA menu. */
export default function SlaRulesModal() {
  const { open, key: preset } = useStore((s) => s.slaModal);
  const close = useStore((s) => s.closeSlaModal);
  const f = useStore((s) => s.filters);
  const { data: opts } = useOptions();
  const { data: rules } = useSlaRules();
  const qc = useQueryClient();
  const [scope, setScope] = useState<"test" | "tag">("test");
  const [target, setTarget] = useState("");
  const [cells, setCells] = useState(blank());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const key = target ? `${scope}:${target}` : "";
  const existing = useMemo(() => rules?.rules.find((r) => r.key === key), [rules, key]);

  // jump straight to a given rule (e.g. clicked from the Tests tab)
  useEffect(() => {
    if (open && preset) { const [sc, ...rest] = preset.split(":"); setScope(sc as "test" | "tag"); setTarget(rest.join(":")); }
  }, [open, preset]);
  // load the stored values whenever the target changes
  useEffect(() => {
    const c = blank();
    for (const [k, v] of Object.entries(existing?.rules ?? {})) if (c[k]) c[k] = v === null ? { value: "", off: true } : { value: String(v), off: false };
    setCells(c);
  }, [existing, key]);

  if (!open) return null;
  const save = async (clear = false) => {
    setBusy(true); setErr("");
    try {
      const body: Record<string, number | null> = {};
      if (!clear) for (const [k, c] of Object.entries(cells)) { if (c.off) body[k] = null; else if (c.value.trim() !== "" && !isNaN(+c.value)) body[k] = +c.value; }
      await api.putSlaRule(key, body);
      await qc.invalidateQueries();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const options = scope === "test" ? (opts?.tests ?? []).map((t) => ({ v: t.key, l: t.label })) : (opts?.tags ?? []).map((t) => ({ v: t.name, l: t.name }));
  const globalVal = (k: string) => (f.sla[k] ? `global: ${f.sla[k]}` : "global: off");

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="box" role="dialog" aria-modal aria-label="SLA rules" style={{ width: "min(760px,100%)" }}>
        <button className="mclose" onClick={close} aria-label="Close">✕</button>
        <h2>SLA rules per test and tag</h2>
        <p className="sub">Priority: <b>test rule → tag rule → global rule</b> (the SLA menu in the header). Leave a metric empty to inherit it, or tick <i>off</i> to ignore it for this test or tag.</p>
        <div className="row2">
          <div><label>Applies to</label><select value={scope} onChange={(e) => { setScope(e.target.value as "test" | "tag"); setTarget(""); }}><option value="test">A single test</option><option value="tag">Every run with a tag</option></select></div>
          <div><label>{scope === "test" ? "Test" : "Tag"}</label>
            <select value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose…</option>{options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select></div>
        </div>
        {target && (
          <div style={{ marginTop: 12 }}>
            {SLA_METRICS.map((m) => (
              <div key={m.key} style={{ display: "grid", gridTemplateColumns: "1fr 110px 60px 110px 50px", gap: 8, alignItems: "center", padding: "3px 0" }}>
                <span>{m.label} <small className="sub">({m.hint})</small></span>
                <input type="number" min={0} step={m.step} placeholder="inherit" disabled={cells[m.key].off} value={cells[m.key].value}
                  onChange={(e) => setCells({ ...cells, [m.key]: { value: e.target.value, off: false } })} />
                <span className="sub">{m.unit}</span>
                <span className="sub" style={{ fontSize: 11 }}>{globalVal(m.key)}</span>
                <label style={{ display: "flex", gap: 4, alignItems: "center", margin: 0 }}><input type="checkbox" checked={cells[m.key].off} onChange={(e) => setCells({ ...cells, [m.key]: { value: "", off: e.target.checked } })} />off</label>
              </div>
            ))}
            <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
              <button className="btn pri" disabled={busy} onClick={() => save()}>Save rule</button>
              {existing && <button className="btn" disabled={busy} onClick={() => save(true)}>Remove rule</button>}
            </div>
          </div>
        )}
        {err && <div className="err">{err}</div>}
        <h3 style={{ margin: "20px 0 6px" }}>Existing rules</h3>
        {!rules?.rules.length ? <p className="sub">None yet – every test uses the global SLA.</p> : (
          <div className="tw" style={{ maxHeight: 200 }}>
            <table className="t"><tbody>
              {rules.rules.map((r) => (
                <tr key={r.key} className="r" onClick={() => { setScope(r.scope); setTarget(r.key.slice(r.scope.length + 1)); }}>
                  <td><span className="tag" style={{ borderColor: "var(--s1)", color: "var(--s1)" }}>{r.scope}</span></td><td className="wr">{r.name}</td>
                  <td className="wr sub">{Object.entries(r.rules).map(([k, v]) => `${k} ${v === null ? "off" : (k === "tput" ? "< " : "> ") + v}`).join(" · ")}</td>
                </tr>
              ))}
            </tbody></table>
          </div>
        )}
      </div>
    </div>
  );
}
