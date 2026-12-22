import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { enableMetrics } from '@collector/metrics';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { DEFAULT_PORT, SERVICE_NAME } from './service.constants';

async function bootstrap(): Promise<void> {
  const app = configureApp(await NestFactory.create(AppModule));
  const port = Number(process.env.NOTIFICATION_SERVICE_PORT ?? process.env.PORT ?? DEFAULT_PORT);
  // Métriques Prometheus sur leur propre port (METRICS_PORT, fixé par le chart Helm), jamais
  // routé par la gateway.
  await enableMetrics(app, SERVICE_NAME);
  await app.listen(port);
  Logger.log(`${SERVICE_NAME} démarré sur le port ${port}`, 'Bootstrap');
}

void bootstrap();
