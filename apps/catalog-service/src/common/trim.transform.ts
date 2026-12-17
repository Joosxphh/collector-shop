import { Transform } from 'class-transformer';

/** Supprime les espaces autour d'une chaîne (laisse les autres types intacts pour la validation). */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
