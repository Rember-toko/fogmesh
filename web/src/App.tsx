import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import Home from "./pages/Home";
import Drive from "./pages/Drive";
import Ops from "./pages/Ops";
import Scenarios from "./pages/Scenarios";
import Optimiser from "./pages/Optimiser";
import Vision from "./pages/Vision";
import { Icon } from "./components/Icon";
import { ModeBadge } from "./components/ui";
import { REGIONS, setRegion, useRegion } from "./lib/region";

export default function App() {
  const { pathname } = useLocation();
  const page = (["drive", "routes", "vision", "ops", "scenarios"].find((p) => pathname.startsWith(`/${p}`)) ?? "home") as string;
  const region = useRegion();
  return (
    <div className={`app page-${page}`}>
      <header className="bar">
        <NavLink to="/" className="brand" aria-label="FogMesh home">
          <img src="/icons/icon.svg" alt="" width={28} height={28} />
          <span>FogMesh</span>
        </NavLink>
        <nav className="tabs" aria-label="Sections">
          <NavLink to="/drive"><Icon name="car" /><span>Drive</span></NavLink>
          <NavLink to="/routes"><Icon name="route" /><span>Routes</span></NavLink>
          <NavLink to="/vision"><Icon name="eye" /><span>Vision</span></NavLink>
          <NavLink to="/ops"><Icon name="map" /><span>Operations</span></NavLink>
          <NavLink to="/scenarios"><Icon name="chart" /><span>Scenarios</span></NavLink>
        </nav>
        <div className="bar-end">
          <div className="city-switch" role="radiogroup" aria-label="City">
            {REGIONS.map((r) => (
              <button key={r.id} role="radio" aria-checked={region.id === r.id} className={region.id === r.id ? "on" : ""} onClick={() => setRegion(r.id)}>{r.short}</button>
            ))}
          </div>
          {page !== "home" && <ModeBadge mode={page === "scenarios" ? "scenario" : "live"} />}
        </div>
      </header>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/drive" element={<Drive />} />
        <Route path="/ops" element={<Ops />} />
        <Route path="/scenarios" element={<Scenarios />} />
        <Route path="/routes" element={<Optimiser />} />
        <Route path="/vision" element={<Vision />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </div>
  );
}
