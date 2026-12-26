import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

export function CopyButton({
  value,
  label = 'Copy',
  copiedLabel = 'Copied',
  className,
}: {
  readonly value: string;
  readonly label?: string;
  readonly copiedLabel?: string;
  readonly className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-surface px-2.5 text-xs text-muted transition-colors hover:bg-surface-2 hover:text-text',
        className,
      )}
      aria-live="polite"
    >
      {copied ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-gain" /> : <Copy aria-hidden="true" className="h-3.5 w-3.5" />}
      {copied ? copiedLabel : label}
    </button>
  );
}
