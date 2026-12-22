import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { INestApplication, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

export interface OpenApiOptions {
  /** Nom du service, titre du document et nom du fichier (<service>.openapi.json). */
  service: string;
  /** Préfixe du service sur la gateway (/api/catalog…), adresse du serveur du document. */
  prefix: string;
}

/** Document OpenAPI d'une application : routes, DTO, authentification par jeton Bearer. */
export function openApiDocument(app: INestApplication, options: OpenApiOptions): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle(options.service)
    .setVersion('1.0')
    .addServer(options.prefix, 'Gateway (préfixe du service)')
    .addBearerAuth()
    .addSecurityRequirements('bearer')
    .build();
  return SwaggerModule.createDocument(app, config);
}

/**
 * Écrit le document OpenAPI d'un module racine dans <directory>/<service>.openapi.json et
 * renvoie ce chemin. Le mode preview construit le graphe des modules sans instancier les
 * fournisseurs : ni base de données ni courtier de messages. Aucune route ne sert ce document.
 */
export async function writeOpenApiDocument(
  rootModule: Type<unknown>,
  options: OpenApiOptions,
  directory: string,
): Promise<string> {
  const app = await NestFactory.create(rootModule, { preview: true, logger: false });
  try {
    const file = path.join(directory, `${options.service}.openapi.json`);
    writeFileSync(file, `${JSON.stringify(openApiDocument(app, options), null, 2)}\n`);
    return file;
  } finally {
    await app.close();
  }
}
