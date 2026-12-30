import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'neutral' | 'accent' | 'warn' | 'gain' | 'loss';

const TONES: Record<Tone, string> = {
  neutral: 'border-border bg-surface-2 text-muted',
  accent: 'border-border bg-accent-soft text-accent-text',
  warn: 'border-border bg-surface-2 text-warn',
  gain: 'border-border bg-surface-2 text-gain',
  loss: 'border-border bg-surface-2 text-loss',
};

export function Badge({ children, tone = 'neutral', className }: { readonly children: ReactNode; readonly tone?: Tone; readonly className?: string | undefined }) {
  return <span className={cn('inline-flex items-center gap-1.5 rounded-mark border px-1.5 font-mono py-0.5 text-caption font-medium', TONES[tone], className)}>{children}</span>;
}

/** Every illustrative series uses this label; MN-WEB-3. */
export function SimulatedBadge({ className }: { readonly className?: string | undefined }) {
  return (
    <Badge tone="accent" className={className}>
      Simulated
    </Badge>
  );
}
