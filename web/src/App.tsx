import { NavLink, Route, Routes } from "react-router-dom";
import Home from "./pages/Home";
import Drive from "./pages/Drive";
import Ops from "./pages/Ops";
import Scenarios from "./pages/Scenarios";

export default function App() {
  return (
    <div className="app">
      <header className="top">
        <NavLink to="/" className="brand" aria-label="FogMesh home">
          <img src="/icons/icon.svg" alt="" width={26} height={26} /> <span>Fog<b>Mesh</b></span>
        </NavLink>
        <nav>
          <NavLink to="/drive">Drive</NavLink>
          <NavLink to="/ops">Operations</NavLink>
          <NavLink to="/scenarios">Scenarios</NavLink>
        </nav>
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
