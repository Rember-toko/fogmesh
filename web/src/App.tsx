import { Navigate as Redirect, NavLink, Route, Routes, useLocation } from "react-router-dom";
import NavigatePage from "./pages/Navigate";
import Dashcam from "./pages/Dashcam";
import Ops from "./pages/Ops";
import Scenarios from "./pages/Scenarios";
import { Icon } from "./components/Icon";
import { REGIONS, setRegion, useRegion } from "./lib/region";

export default function App() {
  const { pathname } = useLocation();
  const page = (["dashcam", "ops", "scenarios"].find((p) => pathname.startsWith(`/${p}`)) ?? "navigate") as string;
  const region = useRegion();
  return (
    <div className={`app page-${page}`}>
      <header className="bar">
        <NavLink to="/" className="brand" aria-label="FogMesh">
          <img src="/icons/icon.svg" alt="" width={24} height={24} />
          <span>FogMesh</span>
        </NavLink>
        <nav className="tabs" aria-label="Sections">
          <NavLink to="/" end><Icon name="nav" size={16} /><span>Navigate</span></NavLink>
          <NavLink to="/dashcam"><Icon name="camera" size={16} /><span>Dashcam</span></NavLink>
          <NavLink to="/ops"><Icon name="map" size={16} /><span>Live map</span></NavLink>
          <NavLink to="/scenarios"><Icon name="chart" size={16} /><span>What-if</span></NavLink>
        </nav>
        <div className="bar-end">
          {(page === "ops" || page === "scenarios") && (
            <div className="city-switch" role="radiogroup" aria-label="City">
              {REGIONS.map((r) => (
                <button key={r.id} role="radio" aria-checked={region.id === r.id} className={region.id === r.id ? "on" : ""} onClick={() => setRegion(r.id)}>{r.short}</button>
              ))}
            </div>
          )}
          <a className="demo-link" href="https://youtu.be/0TNC6o0jGkg" target="_blank" rel="noopener" aria-label="Watch the demo video on YouTube">
            <Icon name="play" size={14} /><span>Demo video</span>
          </a>
        </div>
      </header>
      <Routes>
        <Route path="/" element={<NavigatePage />} />
        <Route path="/dashcam" element={<Dashcam />} />
        <Route path="/ops" element={<Ops />} />
        <Route path="/scenarios" element={<Scenarios />} />
        <Route path="/drive" element={<Redirect to="/" replace />} />
        <Route path="/routes" element={<Redirect to="/" replace />} />
        <Route path="/vision" element={<Redirect to="/dashcam" replace />} />
        <Route path="*" element={<Redirect to="/" replace />} />
      </Routes>
    </div>
  );
}
