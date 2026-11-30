import { configureClassMerge } from '@rexezuge/web';
import { twMerge } from 'tailwind-merge';

// Full tailwind-merge semantics for the kit's class helpers, registered once at startup (`main.tsx` imports this first): a
// colour passed in `className` replaces the variant's instead of shipping both. The kit skips its built-in merge once a
// merger is registered, and `border` / `ring-2` next to an arbitrary colour value survive either way.
configureClassMerge(twMerge);
