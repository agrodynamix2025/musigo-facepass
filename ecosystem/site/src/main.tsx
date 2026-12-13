import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import './styles.css';
import { Shell } from './ui';
import Home from './pages/Home';
import Gate from './pages/Gate';
import People from './pages/People';
import FestivalMap from './pages/FestivalMap';
import Simulation from './pages/Simulation';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            <Route path="poarta" element={<Gate />} />
            <Route path="oameni" element={<People />} />
            <Route path="harta" element={<FestivalMap />} />
            <Route path="simulare" element={<Simulation />} />
            <Route path="*" element={<Home />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  </StrictMode>,
);
