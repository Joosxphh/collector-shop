import type { ActionState } from '@/lib/action-state';

/**
 * Résultat d'un formulaire, annoncé aux lecteurs d'écran : erreurs (role="alert") ou
 * confirmation (role="status").
 */
export function FormMessages({ state, id }: { state: ActionState; id?: string }) {
  if (state.status === 'idle' || state.messages.length === 0) {
    return null;
  }
  const error = state.status === 'error';
  return (
    <div
      id={id}
      role={error ? 'alert' : 'status'}
      className={error ? 'notice error' : 'notice success'}
    >
      {state.messages.length === 1 ? (
        <p>{state.messages[0]}</p>
      ) : (
        <ul>
          {state.messages.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
