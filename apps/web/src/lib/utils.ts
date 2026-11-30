import { clsx, type ClassValue } from 'clsx';
import { configureClassMerge } from '@rexezuge/web';
import { twMerge } from 'tailwind-merge';

// Full tailwind-merge semantics for the kit's class helpers, registered once: a colour passed in `className` replaces the
// variant's instead of shipping both. Every `components/ui` wrapper imports this module, so the registration is in place
// before any kit component renders (in the app and in the unit suites alike).
configureClassMerge(twMerge);

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
