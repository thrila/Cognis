import { Closing } from '@/components/landing/Closing';
import { FeatureTiles } from '@/components/landing/FeatureTiles';
import { Hero } from '@/components/landing/Hero';
import { HowItWorks } from '@/components/landing/HowItWorks';
import { TwoWorlds } from '@/components/landing/TwoWorlds';
import { usePageTitle } from '@/components/layout/ScrollManager';

export function LandingPage() {
  usePageTitle('Find a trading strategy that works');
  return (
    <>
      <Hero />
      <TwoWorlds />
      <FeatureTiles />
      <HowItWorks />
      <Closing />
    </>
  );
}
