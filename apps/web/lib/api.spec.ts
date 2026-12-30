// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_ENV } from '@/test/jwt';

const getAccessToken = vi.fn<() => Promise<string | null>>();
vi.mock('./session', () => ({ getAccessToken: () => getAccessToken() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

const { api, ApiError, errorMessages, loginPath } = await import('./api');

describe('api', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    for (const [name, value] of Object.entries(TEST_ENV)) {
      vi.stubEnv(name, value);
    }
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    getAccessToken.mockResolvedValue('jeton');
  });

  it('appelle la gateway sans jeton pour une lecture publique', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify([{ id: 'c1' }])));
    await expect(api('/api/catalog/categories')).resolves.toEqual([{ id: 'c1' }]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://gateway.test/api/catalog/categories');
    expect(init.headers).not.toHaveProperty('Authorization');
    expect(init.cache).toBe('no-store');
  });

  it('transmet le jeton de l’utilisateur et le corps JSON', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(
      api('/api/catalog/shops', { method: 'POST', auth: true, body: { name: 'B' } }),
    ).resolves.toBeUndefined();
    const [, init] = fetchMock.mock.calls[0];
    expect(init).toMatchObject({
      method: 'POST',
      body: '{"name":"B"}',
      headers: { Authorization: 'Bearer jeton', 'Content-Type': 'application/json' },
    });
  });

  it('transmet la clé d’idempotence', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 201 }));
    await api('/api/catalog/articles', { method: 'POST', body: {}, idempotencyKey: 'cle' });
    expect(fetchMock.mock.lastCall?.[1].headers).toMatchObject({ 'Idempotency-Key': 'cle' });
  });

  it('demande la connexion sans session, ou si la gateway refuse le jeton', async () => {
    getAccessToken.mockResolvedValueOnce(null);
    await expect(api('/x', { auth: true, returnTo: '/vendeur' })).rejects.toThrow(
      'redirect:/auth/login?returnTo=%2Fvendeur',
    );
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }));
    await expect(api('/x', { auth: true })).rejects.toThrow('redirect:/auth/login?returnTo=%2F');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('transforme une réponse d’erreur en ApiError avec les messages de l’API', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ statusCode: 400, message: ['titre trop long'] }), {
        status: 400,
      }),
    );
    const error = await api('/x').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, messages: ['titre trop long'] });
  });

  it('lit tous les formats de message d’erreur', () => {
    expect(errorMessages({ message: 'Introuvable' }, 'x')).toEqual(['Introuvable']);
    expect(errorMessages({ message: ['a', 1] }, 'x')).toEqual(['a']);
    expect(errorMessages(undefined, 'Bad Gateway')).toEqual(['Bad Gateway']);
    expect(loginPath()).toBe('/auth/login?returnTo=%2F');
  });
});
