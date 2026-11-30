// TODO(sdk): kept local, not the kit's `Button` / `Card` / `Input`. The kit's `cn` runs its built-in group merge before the
// registered `twMerge`, and that merge drops `border` when `border-[var(--color-border)]` follows it (and `focus-visible:ring-2`
// before `focus-visible:ring-[var(--color-accent)]`), so the kit components render with no border and no focus ring.
// Fix in the kit: skip the built-in merge once `configureClassMerge` registered one, or read `-[var(...)]` as a colour.
import { cn } from '../../lib/utils';

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5', className)}>{children}</div>;
}

export function CardHeader({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('flex items-center justify-between mb-4', className)}>{children}</div>;
}

export function CardTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  return <h2 className={cn('text-lg font-semibold text-[var(--color-text-primary)]', className)}>{children}</h2>;
}
