import { Firms } from '@/components/landing/Firms';
import { Closing } from '@/components/landing/Closing';
import { Hero } from '@/components/landing/Hero';
import { HowItWorks } from '@/components/landing/HowItWorks';
import { Gauntlet } from '@/components/landing/Gauntlet';
import { Twelve } from '@/components/landing/Twelve';
import { TwoWorlds } from '@/components/landing/TwoWorlds';
import { Venues } from '@/components/landing/Venues';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { LivePrograms } from '@/pages/ProgramsPage';
import { PromoCallouts } from '@/pages/PromoCallouts';

export function LandingPage() {
  usePageTitle('Break it before the market does');
  return (
    <>
      <Hero />
      <HowItWorks />
      <Twelve />
      <Gauntlet />
      <Venues promo={<PromoCallouts />} />
      <Firms />
      <section id="limits" className="py-20 sm:py-28" aria-labelledby="limits-title">
        <div className="container-page">
          <h2 id="limits-title" className="rise display max-w-2xl text-title">
            Every challenge, with our stop drawn inside theirs.
          </h2>
          <div className="mt-8">
            <LivePrograms />
          </div>
        </div>
      </section>
      <TwoWorlds />
      <Closing />
    </>
  );
}
