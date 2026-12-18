import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import Home from "./pages/Home";
import Drive from "./pages/Drive";
import Ops from "./pages/Ops";
import Scenarios from "./pages/Scenarios";
import { Icon } from "./components/Icon";
import { ModeBadge } from "./components/ui";

export default function App() {
  const { pathname } = useLocation();
  const page = pathname.startsWith("/drive") ? "drive" : pathname.startsWith("/ops") ? "ops" : pathname.startsWith("/scenarios") ? "scenarios" : "home";
  return (
    <div className={`app page-${page}`}>
      <header className="bar">
        <NavLink to="/" className="brand" aria-label="FogMesh home">
          <img src="/icons/icon.svg" alt="" width={28} height={28} />
          <span>FogMesh</span>
        </NavLink>
        <nav className="tabs" aria-label="Sections">
          <NavLink to="/drive"><Icon name="car" /><span>Drive</span></NavLink>
          <NavLink to="/ops"><Icon name="map" /><span>Operations</span></NavLink>
          <NavLink to="/scenarios"><Icon name="chart" /><span>Scenarios</span></NavLink>
        </nav>
        <div className="bar-end">{page !== "home" && <ModeBadge mode={page === "scenarios" ? "scenario" : "live"} />}</div>
      </header>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/drive" element={<Drive />} />
        <Route path="/ops" element={<Ops />} />
        <Route path="/scenarios" element={<Scenarios />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </div>
  );
}
