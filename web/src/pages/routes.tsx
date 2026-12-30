import { Navigate, Route, Routes } from 'react-router-dom';
import { lazy } from 'react';
import { NotFoundPage } from '@/pages/NotFoundPage';

// One script per page. The paths are fixed text, so no input can choose what is loaded.
const LandingPage = lazy(async () => ({ default: (await import('@/pages/LandingPage')).LandingPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const ProgramsPage = lazy(async () => ({ default: (await import('@/pages/ProgramsPage')).ProgramsPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const PublicBoardPage = lazy(async () => ({ default: (await import('@/pages/PublicBoard')).PublicBoardPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const PublicProfilePage = lazy(async () => ({ default: (await import('@/pages/PublicProfile')).PublicProfilePage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const DocsPage = lazy(async () => ({ default: (await import('@/pages/DocsPage')).DocsPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const PaperPage = lazy(async () => ({ default: (await import('@/pages/PaperPage')).PaperPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const RoadmapPage = lazy(async () => ({ default: (await import('@/pages/RoadmapPage')).RoadmapPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const TapesPage = lazy(async () => ({ default: (await import('@/pages/TapesPage')).TapesPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const FilmPage = lazy(async () => ({ default: (await import('@/pages/FilmPage')).FilmPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const PrivacyPage = lazy(async () => ({ default: (await import('@/pages/Legal')).PrivacyPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out
const TermsPage = lazy(async () => ({ default: (await import('@/pages/Legal')).TermsPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, splits the page out

// The public pages. Keys and agents live in the workspace (/app/connect), behind sign-in.
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/venues" element={<ProgramsPage />} />
      <Route path="/leaderboard" element={<PublicBoardPage />} />
      <Route path="/u/:handle" element={<PublicProfilePage />} />
      <Route path="/tapes" element={<TapesPage />} />
      <Route path="/docs" element={<DocsPage />} />
      <Route path="/paper" element={<PaperPage />} />
      <Route path="/roadmap" element={<RoadmapPage />} />
      <Route path="/film" element={<FilmPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/programs" element={<Navigate to="/venues" replace />} />
      <Route path="/keys" element={<Navigate to="/app/connect" replace />} />
      <Route path="/dashboard" element={<Navigate to="/app/connect" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
