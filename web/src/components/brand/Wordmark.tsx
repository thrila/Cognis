import type { ReactElement } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'light' | 'dark' | 'auto';

// With `auto`, both images are in the page and CSS shows the one for the current theme
// (styles.css, .on-dark-theme / .on-light-theme), so a forced theme is followed too.
const both = (render: (tone: 'light' | 'dark', className: string) => ReactElement) => (
  <>
    {render('light', 'on-dark-theme')}
    {render('dark', 'on-light-theme')}
  </>
);

export interface WordmarkProps {
  /** `light` is for dark surfaces, `dark` for light ones; `auto` follows the page's theme. */
  readonly tone?: Tone;
  readonly height?: number;
  readonly className?: string;
}

export function Wordmark({ tone = 'auto', height = 26, className }: WordmarkProps) {
  const img = (t: 'light' | 'dark', extra?: string) => (
    <img
      key={t}
      src={`/brand/cognis-wordmark-${t}.webp`}
      alt="Cognis"
      width={Math.round((height * 476) / 144)}
      height={height}
      style={{ height }}
      className={cn('w-auto select-none', extra, className)}
      draggable={false}
    />
  );
  return tone === 'auto' ? both(img) : img(tone);
}

export interface MarkProps {
  readonly tone?: Tone;
  readonly size?: number;
  readonly className?: string;
  readonly alt?: string;
}

export function Mark({ tone = 'auto', size = 28, className, alt = '' }: MarkProps) {
  const img = (t: 'light' | 'dark', extra?: string) => (
    <img
      key={t}
      src={`/brand/cognis-mark-${t}.webp`}
      alt={alt}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={cn('select-none object-contain', extra, className)}
      draggable={false}
    />
  );
  return tone === 'auto' ? both(img) : img(tone);
}
