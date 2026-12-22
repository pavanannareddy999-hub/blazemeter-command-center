import { useAppState, useRefreshOnSyncDone } from "./hooks";
import { AREA_TABS, type Tab, useStore } from "./store";
import Header from "./components/Header";
import Filters from "./components/Filters";
import ConnectModal from "./components/ConnectModal";
import RunDrawer from "./components/RunDrawer";
import { Empty } from "./components/ui";
import Overview from "./pages/Overview";
import Breakdown from "./pages/Breakdown";
import Projects from "./pages/Projects";
import Tests from "./pages/Tests";
import Runs from "./pages/Runs";
import ComparePage from "./pages/ComparePage";
import Regressions from "./pages/Regressions";
import Releases from "./pages/Releases";
import Trends from "./pages/Trends";
import ServiceVirtualization from "./pages/ServiceVirtualization";
import ApiMonitoring from "./pages/ApiMonitoring";
import SlaRulesModal from "./components/SlaRulesModal";
import { useUrlState } from "./urlState";
import QualityBanner from "./components/QualityBanner";

const TABS: { v: Tab; l: string }[] = [
  { v: "overview", l: "Overview" }, { v: "regressions", l: "Regressions" }, { v: "releases", l: "Releases" }, { v: "breakdown", l: "Breakdown" }, { v: "trends", l: "Trends" }, { v: "projects", l: "Projects" },
  { v: "tests", l: "Tests" }, { v: "runs", l: "Runs" }, { v: "compare", l: "Compare" },
];

export default function App() {
  const { data: state, error } = useAppState();
  useRefreshOnSyncDone();
  useUrlState();
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const showConnect = useStore((s) => s.showConnect);
  const setShowConnect = useStore((s) => s.setShowConnect);
  const cmp = useStore((s) => s.compareIds.length);
  const area = useStore((s) => s.filters.area);
  const tabs = TABS.filter((t) => AREA_TABS[area].includes(t.v));

  return (
    <>
      <Header />
      <main>
        {error ? <Empty>Cannot reach the server: {String(error)}</Empty> : !state ? <Empty>Loading…</Empty> : !state.hasData ? (
          <div className="empty" style={{ padding: "70px 10px" }}>
            <h2 style={{ color: "var(--text)" }}>{state.status.running ? "Syncing your BlazeMeter data…" : "No data yet"}</h2>
            <p>{state.status.running ? state.status.message : "Connect your BlazeMeter account and pick the workspaces to sync."}</p>
            {!state.status.running && <button className="btn pri" onClick={() => setShowConnect(true)}>{state.configured ? "Choose workspaces" : "Connect to BlazeMeter"}</button>}
          </div>
        ) : (
          <>
            <QualityBanner />
            <Filters />
            {area === "sv" ? <ServiceVirtualization /> : area === "apim" ? <ApiMonitoring /> : <>
            <nav className="tabs">
              {tabs.map((t) => <button key={t.v} className={tab === t.v ? "on" : ""} onClick={() => setTab(t.v)}>{t.l}{t.v === "compare" && cmp ? ` (${cmp})` : ""}</button>)}
            </nav>
            {tab === "overview" && <Overview />}
            {tab === "regressions" && <Regressions />}
            {tab === "releases" && <Releases />}
            {tab === "breakdown" && <Breakdown />}
            {tab === "projects" && <Projects />}
            {tab === "tests" && <Tests />}
            {tab === "runs" && <Runs />}
            {tab === "trends" && <Trends />}
            {tab === "compare" && <ComparePage />}
            </>}
          </>
        )}
      </main>
      <RunDrawer />
      <SlaRulesModal />
      {showConnect && <ConnectModal />}
    </>
  );
}
