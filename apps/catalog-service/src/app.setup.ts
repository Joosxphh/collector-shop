import { type INestApplication, ValidationPipe } from '@nestjs/common';

/**
 * Configuration commune à l'application et aux tests d'intégration.
 *
 * ValidationPipe (class-validator) : les champs inconnus sont refusés, les paramètres de
 * requête sont convertis vers les types des DTO, et une erreur de validation renvoie 400
 * avec la liste des champs en cause.
 */
export function configureApp(app: INestApplication): INestApplication {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
  return app;
}
