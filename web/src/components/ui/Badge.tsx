import type { ReactNode } from 'react';
import { badge, type BadgeTone } from './recipe';

export function Badge({ children, tone = 'neutral', className }: { readonly children: ReactNode; readonly tone?: BadgeTone; readonly className?: string | undefined }) {
  return <span className={badge(tone, className)}>{children}</span>;
}

/** Every illustrative series uses this label; MN-WEB-3. */
export function SimulatedBadge({ className }: { readonly className?: string | undefined }) {
  return (
    <Badge tone="accent" className={className}>
      Simulated
    </Badge>
  );
}
