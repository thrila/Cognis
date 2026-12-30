import { lazy, useEffect, type ReactNode } from 'react';
import { useHere } from '@/hooks/location';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { match, router } from '@/platform/router';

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
const PAGES: Readonly<Record<string, () => ReactNode>> = {
  '/': () => <LandingPage />,
  '/venues': () => <ProgramsPage />,
  '/leaderboard': () => <PublicBoardPage />,
  '/tapes': () => <TapesPage />,
  '/docs': () => <DocsPage />,
  '/paper': () => <PaperPage />,
  '/roadmap': () => <RoadmapPage />,
  '/film': () => <FilmPage />,
  '/privacy': () => <PrivacyPage />,
  '/terms': () => <TermsPage />,
};
const MOVED: Readonly<Record<string, string>> = { '/programs': '/venues', '/keys': '/app/connect', '/dashboard': '/app/connect' };

export function AppRoutes(): ReactNode {
  const { path } = useHere();
  // "/docs/" is "/docs".
  const at = path.length > 1 ? path.replace(/\/+$/, '') : path;
  const person = match('/u/:handle', at);
  if (person !== null) return <PublicProfilePage key={at} handle={person['handle'] ?? ''} />;
  const moved = Object.hasOwn(MOVED, at) ? MOVED[at] : undefined;
  if (moved !== undefined) return <Moved to={moved} />;
  const page = Object.hasOwn(PAGES, at) ? PAGES[at] : undefined;
  return page === undefined ? <NotFoundPage /> : page();
}

function Moved({ to }: { readonly to: string }): ReactNode {
  useEffect(() => router.go(to, { replace: true }), [to]);
  return null;
}
