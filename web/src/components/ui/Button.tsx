import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { button } from './recipe';
import { Spinner } from './Spinner';

// The public site's names for the one button (recipe.ts).
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

export const buttonClass = (variant: Variant = 'primary', size: Size = 'md', extra?: string): string => button(variant === 'secondary' ? 'quiet' : variant, size, extra);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: Variant;
  readonly size?: Size;
  readonly loading?: boolean;
  readonly icon?: ReactNode;
}

export function Button({ variant = 'primary', size = 'md', loading = false, icon, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={buttonClass(variant, size, className)} disabled={disabled === true || loading} {...rest}>
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  );
}
