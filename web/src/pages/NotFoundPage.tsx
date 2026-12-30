import { ArrowLeft } from 'lucide-react';
import { Link } from '@/components/link';
import { Page } from '@/components/layout/Page';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { buttonClass } from '@/components/ui/Button';

export function NotFoundPage() {
  usePageTitle('Not found');
  return (
    <Page>
      <p className="font-mono text-sm text-accent-text">404</p>
      <h1 className="mt-2 text-title font-semibold tracking-tight">That page is not on the tape.</h1>
      <p className="mt-3 max-w-md text-sm leading-6 text-muted">
        The link may be old, or the page may not exist yet. The home page and the public guide are this way.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link to="/" className={buttonClass('primary', 'md')}>
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Home
        </Link>
        <Link to="/docs" className={buttonClass('secondary', 'md')}>Read the guide</Link>
      </div>
    </Page>
  );
}
