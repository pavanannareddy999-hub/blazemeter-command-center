import { useEffect } from "react";
import { useStore, type ViewState } from "./store";

const encode = (s: ViewState) => "s=" + encodeURIComponent(JSON.stringify(s));

/** Keeps the whole dashboard state in the URL hash so any view can be bookmarked or shared as a link. */
export function readUrlState(): Partial<ViewState> | null {
  const m = location.hash.match(/[#&]s=([^&]+)/);
  if (!m) return null;
  try { return JSON.parse(decodeURIComponent(m[1])); } catch { return null; }
}

export function useUrlState() {
  useEffect(() => {
    const init = readUrlState();
    if (init) useStore.getState().applyState(init);
    let t: ReturnType<typeof setTimeout>;
    const unsub = useStore.subscribe((s) => {
      clearTimeout(t);
      t = setTimeout(() => {
        const st: ViewState = { tab: s.tab, filters: s.filters, trend: s.trend, breakdownDim: s.breakdownDim, breakdownDim2: s.breakdownDim2, reg: s.reg, release: s.release };
        history.replaceState(null, "", "#" + encode(st));
      }, 250);
    });
    const onHash = () => { const x = readUrlState(); if (x) useStore.getState().applyState(x); };
    window.addEventListener("hashchange", onHash);
    return () => { unsub(); clearTimeout(t); window.removeEventListener("hashchange", onHash); };
  }, []);
}
