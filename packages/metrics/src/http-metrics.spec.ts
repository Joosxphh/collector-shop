import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import {
  Controller,
  Get,
  HttpException,
  type INestApplication,
  Module,
  Param,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createMetricsServer, enableMetrics, routeOf, UNMATCHED_ROUTE } from './http-metrics';
import { Registry } from 'prom-client';

@Controller('articles')
class ArticlesController {
  @Get(':id')
  findOne(@Param('id') id: string): { id: string } {
    if (id === 'panne') throw new HttpException('panne', 503);
    return { id };
  }
}

@Module({ controllers: [ArticlesController] })
class TestModule {}

describe('métriques HTTP', () => {
  let app: INestApplication;
  let metricsServer: Server;
  let metricsUrl: string;
  let apiUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = moduleRef.createNestApplication();
    metricsServer = (await enableMetrics(app, 'service-test', 0)) as Server;
    await app.listen(0, '127.0.0.1');
    apiUrl = await app.getUrl();
    metricsUrl = `http://127.0.0.1:${(metricsServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('compte les requêtes par modèle de route, méthode et code de réponse', async () => {
    await request(apiUrl).get('/articles/a1').expect(200);
    await request(apiUrl).get('/articles/a2').expect(200);
    await request(apiUrl).get('/articles/panne').expect(503);
    await request(apiUrl).get('/inconnue').expect(404);

    const res = await request(metricsUrl).get('/metrics').expect(200);
    expect(res.headers['content-type']).toContain('text/plain');
    const count = (labels: string): string | undefined =>
      new RegExp(`^http_server_request_duration_seconds_count\\{${labels}\\} (\\d+)$`, 'm').exec(
        res.text,
      )?.[1];
    expect(
      count('service="service-test",method="GET",route="/articles/:id",status_code="200"'),
    ).toBe('2');
    expect(
      count('service="service-test",method="GET",route="/articles/:id",status_code="503"'),
    ).toBe('1');
    expect(
      count(`service="service-test",method="GET",route="${UNMATCHED_ROUTE}",status_code="404"`),
    ).toBe('1');
    expect(res.text).toContain('http_server_request_duration_seconds_bucket{le="0.3"');
    expect(res.text).toMatch(/^process_cpu_seconds_total\{service="service-test"\} /m);
  });

  it('ne sert que GET /metrics', async () => {
    await request(metricsUrl).get('/autre').expect(404);
    await request(metricsUrl).post('/metrics').expect(404);
  });

  it("lit le port dans METRICS_PORT et le ferme avec l'application", async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
    const other = moduleRef.createNestApplication();
    process.env.METRICS_PORT = '0';
    const server = (await enableMetrics(other, 'service-test')) as Server;
    delete process.env.METRICS_PORT;
    await other.listen(0, '127.0.0.1');
    expect(server.listening).toBe(true);
    await other.close();
    expect(server.listening).toBe(false);
  });
});

describe('enableMetrics sans METRICS_PORT', () => {
  it("n'ouvre aucun port", async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
    const other = moduleRef.createNestApplication();
    expect(await enableMetrics(other, 'service-test', undefined)).toBeUndefined();
    expect(await enableMetrics(other, 'service-test', '')).toBeUndefined();
    await other.close();
  });
});

describe('routeOf', () => {
  it('assemble le préfixe du routeur et le modèle de la route', () => {
    expect(routeOf({ baseUrl: '/api', route: { path: '/articles/:id' } })).toBe(
      '/api/articles/:id',
    );
  });

  it('sans route trouvée, renvoie une valeur fixe', () => {
    expect(routeOf({ baseUrl: '', route: undefined })).toBe(UNMATCHED_ROUTE);
  });
});

describe('createMetricsServer', () => {
  it('répond 500 si les métriques ne peuvent pas être lues', async () => {
    const registry = new Registry();
    jest.spyOn(registry, 'metrics').mockRejectedValue(new Error('lecture impossible'));
    const server = createMetricsServer(registry);
    await request(server).get('/metrics').expect(500);
  });
});
