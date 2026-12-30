import { Firms } from '@/components/landing/Firms';
import { Closing } from '@/components/landing/Closing';
import { Hero } from '@/components/landing/Hero';
import { HowItWorks } from '@/components/landing/HowItWorks';
import { Gauntlet } from '@/components/landing/Gauntlet';
import { Twelve } from '@/components/landing/Twelve';
import { TwoWorlds } from '@/components/landing/TwoWorlds';
import { Venues } from '@/components/landing/Venues';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { Near } from '@/components/near';
import { Loading } from '@/components/ui';
import { lazy } from 'react';

// What asks the API is a script of its own: the page is read long before anyone scrolls to it.
const LivePrograms = lazy(async () => ({ default: (await import('@/pages/ProgramsPage')).LivePrograms })); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps the API client off the front page
const PromoCallouts = lazy(async () => ({ default: (await import('@/pages/PromoCallouts')).PromoCallouts })); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps the API client off the front page

export function LandingPage() {
  usePageTitle('Break it before the market does');
  return (
    <>
      <Hero />
      <HowItWorks />
      <Twelve />
      <Gauntlet />
      <Venues promo={<Near wait={null}><PromoCallouts /></Near>} />
      <Firms />
      <section id="limits" className="py-20 sm:py-28" aria-labelledby="limits-title">
        <div className="container-page">
          <h2 id="limits-title" className="rise display max-w-2xl text-title">
            Every challenge, with our stop drawn inside theirs.
          </h2>
          <div className="mt-8">
            <Near wait={<Loading label="Loading the challenges" rows={8} />}>
              <LivePrograms />
            </Near>
          </div>
        </div>
      </section>
      <TwoWorlds />
      <Closing />
    </>
  );
}
