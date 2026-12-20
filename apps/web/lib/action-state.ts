import { unstable_rethrow } from 'next/navigation';

/** Résultat d'une action de formulaire, affiché par <FormMessages>. */
export interface ActionState {
  status: 'idle' | 'success' | 'error';
  messages: string[];
  /** Saisie renvoyée après une erreur, pour ne pas la perdre à la remise à zéro du formulaire. */
  values?: Record<string, string>;
}

export const IDLE: ActionState = { status: 'idle', messages: [] };

export const success = (message: string): ActionState => ({
  status: 'success',
  messages: [message],
});

export const failure = (...messages: string[]): ActionState => ({ status: 'error', messages });

/**
 * Erreur d'une action en messages pour l'utilisateur : ceux de l'API (en français), sinon un
 * message générique. Les redirections de Next.js (connexion demandée) sont relancées.
 */
export function toFailure(error: unknown, fallback: string): ActionState {
  unstable_rethrow(error);
  const messages = (error as { messages?: unknown }).messages;
  if (Array.isArray(messages) && messages.length > 0) {
    return failure(...messages.map(String));
  }
  return failure(fallback);
}

/** Champs texte d'un formulaire, à renvoyer avec une erreur. */
export function formValues(form: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  form.forEach((value, name) => {
    if (typeof value === 'string' && !name.startsWith('$')) {
      values[name] = value;
    }
  });
  return values;
}
