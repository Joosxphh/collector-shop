import { type INestApplication, ValidationPipe } from '@nestjs/common';

/** Configuration commune à l'application et aux tests : champs inconnus refusés, DTO convertis. */
export function configureApp(app: INestApplication): INestApplication {
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableShutdownHooks();
  return app;
}
