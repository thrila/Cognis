import { Closing } from '@/components/landing/Closing';
import { FeatureTiles } from '@/components/landing/FeatureTiles';
import { Hero } from '@/components/landing/Hero';
import { HowItWorks } from '@/components/landing/HowItWorks';
import { TokenRail } from '@/components/landing/TokenRail';
import { TwoWorlds } from '@/components/landing/TwoWorlds';
import { usePageTitle } from '@/components/layout/ScrollManager';

export function LandingPage() {
  usePageTitle('Stress-test Solana strategies');
  return (
    <>
      <Hero />
      <TokenRail />
      <TwoWorlds />
      <FeatureTiles />
      <HowItWorks />
      <Closing />
    </>
  );
}
