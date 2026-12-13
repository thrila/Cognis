import { Navigate, Route, Routes } from 'react-router-dom';
import { DocsPage } from '@/pages/DocsPage';
import { LandingPage } from '@/pages/LandingPage';
import { PrivacyPage, TermsPage } from '@/pages/Legal';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { TapesPage } from '@/pages/TapesPage';

// The public pages. Keys and agents live in the workspace (/app/connect), behind sign-in.
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/tapes" element={<TapesPage />} />
      <Route path="/docs" element={<DocsPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/keys" element={<Navigate to="/app/connect" replace />} />
      <Route path="/dashboard" element={<Navigate to="/app/connect" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
