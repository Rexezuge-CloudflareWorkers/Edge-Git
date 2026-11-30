// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FilterBar } from '../apps/web/src/components/shared/FilterBar';
import { LoadMoreButton } from '../apps/web/src/components/shared/LoadMoreButton';
import { OrgCreateModal } from '../apps/web/src/components/org/OrgCreateModal';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, def?: string) => def ?? _key, i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
vi.mock('../apps/web/src/services/profileService', () => ({ createOrg: vi.fn(async () => ({ username: 'acme' })) }));

// The SPA renders the kit's Button, Card and Input through its own components. The kit's `cn` once dropped `border` /
// `ring-2` next to an arbitrary colour value, which left them with no border and no focus ring; these assertions pin that
// both survive, with the kit's built-in merge and again once the app's `tailwind-merge` is registered the way `main.tsx`
// does. The app components are rendered (not the kit's directly) because the root install resolves a second copy of the
// kit, and the registration lands on the copy the app's components import.
const classesOf = (element: HTMLElement): string[] => element.className.split(/\s+/);

function expectKitClasses() {
  it('Button keeps its focus ring next to the arbitrary ring colour', () => {
    render(<LoadMoreButton onLoadMore={() => {}} />);
    const classes = classesOf(screen.getByRole('button', { name: 'Load More' }));
    expect(classes).toContain('focus-visible:ring-2');
    expect(classes).toContain('focus-visible:ring-[var(--color-accent)]');
  });

  it('Card keeps its border next to the arbitrary border colour', () => {
    const { container } = render(<FilterBar title="Filters">body</FilterBar>);
    const classes = classesOf(container.firstElementChild as HTMLElement);
    expect(classes).toContain('border');
    expect(classes).toContain('border-[var(--color-border)]');
  });

  it('Input keeps its border next to the arbitrary border colour', () => {
    render(<OrgCreateModal showNotice={() => {}} onCreated={() => {}} onClose={() => {}} />);
    const input = document.body.querySelector('input');
    expect(input).not.toBeNull();
    const classes = classesOf(input as HTMLElement);
    expect(classes).toContain('border');
    expect(classes).toContain('border-[var(--color-border)]');
  });

  it('a class passed to the Button still lands on it', () => {
    render(<LoadMoreButton onLoadMore={() => {}} className="bg-[#ff0000]" />);
    expect(classesOf(screen.getByRole('button', { name: 'Load More' }))).toContain('bg-[#ff0000]');
  });

  it('the Button does not submit a surrounding form by default', () => {
    render(<LoadMoreButton onLoadMore={() => {}} />);
    expect(screen.getByRole('button', { name: 'Load More' }).getAttribute('type')).toBe('button');
  });
}

describe('kit components with the kit merge', () => {
  expectKitClasses();
});

describe('kit components with tailwind-merge registered', () => {
  beforeAll(async () => {
    await import('../apps/web/src/lib/classMerge');
  });
  expectKitClasses();

  it('lets a colour passed in className replace the variant colour', () => {
    render(<LoadMoreButton onLoadMore={() => {}} className="bg-[#ff0000]" />);
    const classes = classesOf(screen.getByRole('button', { name: 'Load More' }));
    expect(classes).toContain('bg-[#ff0000]');
    expect(classes).not.toContain('bg-transparent');
  });

  it('keeps the small size text-xs over the base text-sm', () => {
    render(<LoadMoreButton onLoadMore={() => {}} />);
    const classes = classesOf(screen.getByRole('button', { name: 'Load More' }));
    expect(classes).toContain('text-xs');
    expect(classes).not.toContain('text-sm');
  });
});
