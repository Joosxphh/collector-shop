'use server';

import { redirect } from 'next/navigation';
import { buildLogoutUrl } from '@/lib/oidc';
import { clearSession, getIdToken } from '@/lib/session';

/** Déconnexion : cookies effacés, puis fin de la session Keycloak. */
export async function logout(): Promise<never> {
  const idToken = await getIdToken();
  await clearSession();
  redirect(buildLogoutUrl(idToken).href);
}
