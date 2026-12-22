import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAlertStatus, useAppState } from "../hooks";
import { fmtAgo } from "../format";
import { useStore } from "../store";
import type { Workspace } from "../types";

export default function ConnectModal() {
  const { data: state } = useAppState();
  const qc = useQueryClient();
  const close = () => useStore.getState().setShowConnect(false);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [remember, setRemember] = useState(true);
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [chosen, setChosen] = useState<number[]>(state?.lastCfg?.workspaces ?? []);
  const [days, setDays] = useState(state?.lastCfg?.days ?? 90);
  const [max, setMax] = useState(state?.lastCfg?.max ?? 500);
  const [user, setUser] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const connected = !!state?.configured;
  const { data: alert } = useAlertStatus();
  const [alertMsg, setAlertMsg] = useState("");
  const [apimToken, setApimToken] = useState("");
  const [apimRemember, setApimRemember] = useState(true);
  const [apimMsg, setApimMsg] = useState("");
  const saveApim = () => wrap(async () => {
    const r = await api.apimConnect(apimToken, apimRemember);
    setApimToken(""); setApimMsg(`Token accepted (${r.buckets} bucket${r.buckets === 1 ? "" : "s"} visible). It is used on the next sync.`);
    qc.invalidateQueries({ queryKey: ["state"] });
  });
  const dropApim = () => wrap(async () => { await api.apimDisconnect(); setApimMsg(""); qc.invalidateQueries({ queryKey: ["state"] }); });
  const testAlert = () => wrap(async () => { const r = await api.alertTest(); setAlertMsg(`Test alert sent via ${r.sent.join(" and ")}.` + (r.errors.length ? ` Failed: ${r.errors.join("; ")}` : "")); });

  const wrap = async (fn: () => Promise<void>) => {
    setBusy(true); setErr("");
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const connect = () => wrap(async () => {
    const r = await api.connect(key, secret, remember);
    setWorkspaces(r.workspaces); setUser(r.user); setSecret("");
    if (!chosen.length && r.workspaces.length) setChosen([r.workspaces[0].id]);
    qc.invalidateQueries({ queryKey: ["state"] });
  });
  const loadWs = () => wrap(async () => { const r = await fetch("/api/workspaces").then((x) => x.json()); if (r.detail) throw new Error(r.detail); setWorkspaces(r.workspaces); });
  const sync = () => wrap(async () => {
    await api.startSync({ workspaces: chosen, days, max });
    qc.invalidateQueries({ queryKey: ["state"] });
    close();
  });
  const disconnect = () => wrap(async () => { await api.disconnect(); setWorkspaces(null); qc.invalidateQueries({ queryKey: ["state"] }); });

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="box" role="dialog" aria-modal aria-label="Connect to BlazeMeter">
        <button className="mclose" onClick={close} aria-label="Close">✕</button>
        <h2>{connected ? "Sync settings" : "Connect to BlazeMeter"}</h2>
        {state?.demo && <p className="note">Demo mode is on, so the data shown is generated. Set <code>BM_DEMO=false</code> to connect for real.</p>}
        {!connected && !state?.demo && (
          <>
            <p className="sub">Create an API key in BlazeMeter under <b>Settings → API Keys</b>. It is only used by this server to read your data.</p>
            <label>API key ID</label><input type="text" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
            <label>API key secret</label><input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember on this server (stored encrypted, so you only connect once)</label>
            <div style={{ marginTop: 14 }}><button className="btn pri" disabled={busy || !key || !secret} onClick={connect}>{busy ? "Connecting…" : "Connect"}</button></div>
          </>
        )}
        {connected && !workspaces && <div style={{ marginTop: 8 }}><button className="btn" disabled={busy} onClick={loadWs}>Choose workspaces to sync</button></div>}
        {connected && state?.remembered && <p className="note">Credentials are remembered on the server.</p>}
        {workspaces && (
          <>
            {user && <p className="sub">Connected as <b>{user}</b>.</p>}
            <label>Workspaces to sync</label>
            <div style={{ maxHeight: 190, overflow: "auto", border: "1px solid var(--bd)", borderRadius: 9, padding: 6 }}>
              {workspaces.map((w) => (
                <label key={w.id} style={{ display: "flex", gap: 8, alignItems: "center", margin: 0, padding: 4, color: "var(--text)", fontSize: 13 }}>
                  <input type="checkbox" checked={chosen.includes(w.id)} onChange={() => setChosen(chosen.includes(w.id) ? chosen.filter((x) => x !== w.id) : [...chosen, w.id])} />
                  {w.name} <span className="sub">#{w.id}</span>
                </label>
              ))}
            </div>
            <div className="row2">
              <div><label>History (days)</label><input type="number" min={1} max={730} value={days} onChange={(e) => setDays(+e.target.value)} /></div>
              <div><label>Max runs per project</label><input type="number" min={10} max={5000} value={max} onChange={(e) => setMax(+e.target.value)} /></div>
            </div>
            <div style={{ marginTop: 14 }}><button className="btn pri" disabled={busy || !chosen.length} onClick={sync}>Sync now</button></div>
          </>
        )}
        {!state?.demo && (
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--bd)" }}>
            <b>API Monitoring <span className="sub">(optional)</span></b>
            {state?.apimConfigured ? (
              <p className="sub" style={{ margin: "4px 0" }}>An API Monitoring token is set{state.apimRemembered ? " and remembered on the server" : ""}. {apimMsg}{" "}
                <button className="tv" disabled={busy} onClick={dropApim}>Remove token</button></p>
            ) : (
              <>
                <p className="sub" style={{ margin: "4px 0" }}>API Monitoring uses its own access token, not the API key above. Create one in BlazeMeter under <b>API Monitoring → your profile → Personal access tokens</b>. It is sent only to BlazeMeter's API Monitoring service.</p>
                <input type="password" placeholder="API Monitoring access token" value={apimToken} onChange={(e) => setApimToken(e.target.value)} autoComplete="off" style={{ width: "100%" }} />
                <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={apimRemember} onChange={(e) => setApimRemember(e.target.checked)} />Remember on this server (stored encrypted)</label>
                <button className="btn" disabled={busy || !apimToken.trim()} onClick={saveApim}>Check &amp; save token</button> <span className="sub">{apimMsg}</span>
              </>
            )}
          </div>
        )}
        {connected && alert && (
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--bd)" }}>
            <b>Alerts</b>
            {alert.channels.length ? (
              <>
                <p className="sub" style={{ margin: "4px 0" }}>Sending via {alert.channels.join(" + ")}{alert.emailTo ? ` to ${alert.emailTo}` : ""} after each sync, for new {alert.alertOn.join(" and ")}s (regression = {alert.regressionPct}% worse than baseline).
                  {alert.last ? ` Last alert ${fmtAgo(alert.last.at)}: ${alert.last.breaches} breach(es), ${alert.last.regressions} regression(s)${alert.last.error ? ` – error: ${alert.last.error}` : ""}.` : " Nothing sent yet."}</p>
                <button className="btn" disabled={busy} onClick={testAlert}>Send test alert</button> <span className="sub">{alertMsg}</span>
              </>
            ) : <p className="sub" style={{ margin: "4px 0" }}>Not configured. Set <code>BM_SMTP_HOST</code>, <code>BM_ALERT_FROM</code>, <code>BM_ALERT_TO</code> and/or <code>BM_ALERT_WEBHOOK_URL</code> (Slack / Teams) and restart – see the README.</p>}
          </div>
        )}
        {connected && <p className="note"><button className="tv" onClick={disconnect}>Disconnect &amp; forget key</button> The server also re-syncs every {state?.syncIntervalMinutes} min using the last settings.</p>}
        {err && <div className="err">{err}</div>}
      </div>
    </div>
  );
}
