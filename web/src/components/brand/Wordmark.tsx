import { cn } from '@/lib/cn';

export interface WordmarkProps {
  /** `light` is for dark surfaces; `dark` is for light surfaces. */
  readonly tone?: 'light' | 'dark';
  readonly height?: number;
  readonly className?: string;
}

export function Wordmark({ tone = 'light', height = 26, className }: WordmarkProps) {
  return (
    <img
      src={`/brand/cognis-wordmark-${tone}.png`}
      alt="Cognis"
      height={height}
      style={{ height }}
      className={cn('w-auto select-none', className)}
      draggable={false}
    />
  );
}

export interface MarkProps {
  readonly tone?: 'light' | 'dark';
  readonly size?: number;
  readonly className?: string;
  readonly alt?: string;
}

export function Mark({ tone = 'light', size = 28, className, alt = '' }: MarkProps) {
  return (
    <img
      src={`/brand/cognis-mark-${tone}.png`}
      alt={alt}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={cn('select-none object-contain', className)}
      draggable={false}
    />
  );
}
