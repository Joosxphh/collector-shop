import { vi } from 'vitest';

/** redirect() et notFound() de Next.js : des erreurs repérables dans les tests. */
export const navigationMock = () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), {
      digest: `NEXT_REDIRECT;replace;${url};307;`,
    });
  }),
  notFound: vi.fn(() => {
    throw Object.assign(new Error('NEXT_HTTP_ERROR_FALLBACK;404'), {
      digest: 'NEXT_HTTP_ERROR_FALLBACK;404',
    });
  }),
  unstable_rethrow: (error: unknown) => {
    if (String((error as { digest?: unknown })?.digest ?? '').startsWith('NEXT_')) {
      throw error;
    }
  },
  usePathname: () => '/articles/1',
});
