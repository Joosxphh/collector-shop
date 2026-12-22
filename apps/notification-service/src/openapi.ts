import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { SERVICE_NAME } from './service.constants';

/**
 * Description OpenAPI du service, générée hors ligne (pnpm openapi) : aucune route ne la sert,
 * dans aucun environnement. Le mode preview construit le graphe des modules sans instancier
 * les fournisseurs : ni base de données ni RabbitMQ. Elle sert au scan d'API OWASP ZAP.
 */
async function generate(output: string): Promise<void> {
  const app = await NestFactory.create(AppModule, { preview: true, logger: false });
  const config = new DocumentBuilder()
    .setTitle(SERVICE_NAME)
    .setVersion('1.0')
    .addServer('/api/notification', 'Gateway (préfixe du service)')
    .addBearerAuth()
    .addSecurityRequirements('bearer')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  writeFileSync(output, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
}

void generate(process.argv[2] ?? 'openapi.json');
