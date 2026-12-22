import path from 'node:path';
import { writeOpenApiDocument } from '@collector/openapi';
import { AppModule } from './app.module';
import { SERVICE_NAME } from './service.constants';

// Description OpenAPI du service (pnpm openapi, après le build), écrite dans docs/api/ pour le
// scan d'API OWASP ZAP (docs/security/zap.md). Aucune route ne la sert.
void writeOpenApiDocument(
  AppModule,
  { service: SERVICE_NAME, prefix: '/api/notification' },
  path.join(__dirname, '../../../docs/api'),
);
