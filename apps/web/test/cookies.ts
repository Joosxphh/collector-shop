import { vi } from 'vitest';

/** Magasin de cookies en mémoire, à la place de cookies() de next/headers. */
export function cookieJar() {
  const values = new Map<string, string>();
  const store = {
    get: vi.fn((name: string) =>
      values.has(name) ? { name, value: values.get(name) } : undefined,
    ),
    set: vi.fn((name: string, value: string) => values.set(name, value)),
    delete: vi.fn((name: string) => values.delete(name)),
  };
  return { values, store };
}
