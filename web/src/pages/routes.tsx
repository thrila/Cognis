import { Navigate, Route, Routes } from 'react-router-dom';
import { DocsPage } from '@/pages/DocsPage';
import { KeysPage } from '@/pages/KeysPage';
import { LandingPage } from '@/pages/LandingPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { TapesPage } from '@/pages/TapesPage';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/tapes" element={<TapesPage />} />
      <Route path="/docs" element={<DocsPage />} />
      <Route path="/keys" element={<KeysPage />} />
      <Route path="/dashboard" element={<Navigate to="/keys" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
