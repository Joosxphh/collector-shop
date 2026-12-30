import { BadRequestException, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

const VALID_KEY = /^[\w-]{16,64}$/;

/** Valeur de l'en-tête Idempotency-Key (un UUID, par exemple), ou undefined s'il est absent. */
export function readIdempotencyKey(value: string | undefined): string | undefined {
  if (value !== undefined && !VALID_KEY.test(value)) {
    throw new BadRequestException([
      'Idempotency-Key : 16 à 64 lettres, chiffres, tirets ou tirets bas',
    ]);
  }
  return value;
}

export const IdempotencyKey = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  readIdempotencyKey(context.switchToHttp().getRequest<Request>().get('idempotency-key')),
);
