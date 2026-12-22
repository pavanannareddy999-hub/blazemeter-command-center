import { useAppState } from "../hooks";
import { useStore } from "../store";
import SlaPopover from "./SlaPopover";
import { fmtAgo } from "../format";

export default function Header() {
  const { data } = useAppState();
  const theme = useStore((s) => s.theme);
  const toggleTheme = useStore((s) => s.toggleTheme);
  const setShowConnect = useStore((s) => s.setShowConnect);
  const area = useStore((s) => s.filters.area);
  const syncing = data?.status.running;
  const live = data?.configured && !data.demo;

  return (
    <>
      <div id="prog" style={{ width: syncing ? `${Math.max(4, (data?.status.progress ?? 0) * 100)}%` : 0, opacity: syncing ? 1 : 0 }} />
      <header className="top">
        <div className="logo" aria-hidden><svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17l5-6 4 4 8-10" /></svg></div>
        <div><h1>BlazeMeter Command Center</h1><div className="sub">{syncing ? data?.status.message : data?.syncedAt ? `Last synced ${fmtAgo(data.syncedAt)}` : "No data synced yet"}</div></div>
        <span className="sp" />
        {data?.demo && <span className="badge demo">DEMO DATA</span>}
        {live && <span className="badge live">{syncing ? "SYNCING…" : "LIVE"}</span>}
        {area === "performance" && <SlaPopover />}
        <button className="btn" onClick={toggleTheme} aria-label="Toggle theme">{theme === "dark" ? "☀" : "☾"}</button>
        {!data?.demo && <button className={`btn ${data?.configured ? "" : "pri"}`} onClick={() => setShowConnect(true)}>{data?.configured ? "⚙ Sync settings" : "Connect"}</button>}
      </header>
      {data?.status.error && <div className="err" style={{ padding: "8px 24px" }}>Sync failed: {data.status.error}</div>}
    </>
  );
}
