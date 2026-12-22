// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { formValues, toFailure } from './action-state';

describe('toFailure', () => {
  it('reprend les messages de l’API', () => {
    expect(toFailure(new ApiError(400, ['titre trop long']), 'erreur')).toEqual({
      status: 'error',
      messages: ['titre trop long'],
    });
  });

  it('donne un message générique pour une autre erreur', () => {
    expect(toFailure(new Error('réseau'), 'Service indisponible')).toEqual({
      status: 'error',
      messages: ['Service indisponible'],
    });
  });

  it('relance une redirection de Next.js', () => {
    const redirect = Object.assign(new Error('NEXT_REDIRECT'), {
      digest: 'NEXT_REDIRECT;replace;/auth/login;307;',
    });
    expect(() => toFailure(redirect, 'x')).toThrow('NEXT_REDIRECT');
  });
});

describe('formValues', () => {
  it('renvoie les champs texte, sans les champs internes de React', () => {
    const form = new FormData();
    form.set('title', 'Vinyle');
    form.set('$ACTION_ID_1', '');
    expect(formValues(form)).toEqual({ title: 'Vinyle' });
  });
});
