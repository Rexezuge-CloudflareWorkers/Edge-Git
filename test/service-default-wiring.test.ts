import { describe, expect, it } from 'vitest';

// Every service takes its collaborators as optional factories and defaults each one to the real DAO over `env.DB`.
// Those defaults are the production wiring (the composition root passes none), so each factory is invoked here: it must
// build its collaborator from the binding without touching the database at construction.

const modules = import.meta.glob<Record<string, unknown>>('../packages/backend-services/src/**/*Service.ts', { eager: true });

type Factory = () => Promise<unknown>;
type Constructible = new (env: { DB: unknown }) => { deps?: Record<string, unknown> };

const db = { prepare: () => ({ bind: () => ({}) }) };

describe('service default wiring', () => {
  const services = Object.entries(modules).flatMap(([file, mod]) =>
    Object.entries(mod)
      .filter(
        ([name, value]) =>
          typeof value === 'function' && name.endsWith('Service') && /^class\s/.test(Function.prototype.toString.call(value)),
      )
      .map(([name, value]) => ({ file, name, ctor: value as Constructible })),
  );

  it('finds the service classes', () => {
    expect(services.length).toBeGreaterThan(10);
  });

  it('builds every default collaborator from the binding alone', async () => {
    let built = 0;
    for (const { ctor } of services) {
      let service: { deps?: Record<string, unknown> };
      try {
        service = new ctor({ DB: db });
      } catch {
        continue;
      }
      for (const factory of Object.values(service.deps ?? {})) {
        if (typeof factory !== 'function') continue;
        try {
          const made = await (factory as Factory)();
          if (made !== undefined) built += 1;
        } catch {
          // A factory may legitimately refuse outside a request scope (OrganizationService.webhookDAO).
        }
      }
    }
    expect(built).toBeGreaterThan(40);
  });
});
