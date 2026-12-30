import {
  ConflictException,
  Controller,
  Get,
  type INestApplication,
  Logger,
  Module,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { DatabaseTimeoutError, UNAVAILABLE_MESSAGE } from './database-unavailable';
import { DatabaseModule } from './database.module';
import { BACKGROUND_QUERY_TIMEOUT_MS, remainingMs, REQUEST_DEADLINE_MS } from './deadline';

const query = jest.fn();

@Controller()
class TestController {
  @Get('remaining')
  async remaining() {
    await Promise.resolve();
    return { ms: remainingMs() };
  }

  @Get('timeout')
  timeout() {
    throw new DatabaseTimeoutError();
  }

  @Get('conflict')
  conflict() {
    throw new ConflictException('déjà pris');
  }
}

@Module({ providers: [{ provide: DataSource, useValue: { query } }], exports: [DataSource] })
class FakeDataSourceModule {}

describe('DatabaseModule', () => {
  let app: INestApplication;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const moduleRef = await Test.createTestingModule({
      imports: [{ module: FakeDataSourceModule, global: true }, DatabaseModule],
      controllers: [TestController],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  const get = (path: string) => request(app.getHttpServer()).get(path);

  it('limite le temps en base d’une requête HTTP, pas du travail de fond', async () => {
    const { body } = await get('/remaining').expect(200);
    expect(body.ms).toBeGreaterThan(0);
    expect(body.ms).toBeLessThanOrEqual(REQUEST_DEADLINE_MS);
    expect(remainingMs()).toBe(BACKGROUND_QUERY_TIMEOUT_MS);
  });

  it('répond 503 sans la cause, et laisse passer les autres erreurs', async () => {
    const { body } = await get('/timeout').expect(503);
    expect(body).toEqual({
      statusCode: 503,
      message: UNAVAILABLE_MESSAGE,
      error: 'Service Unavailable',
    });
    expect((await get('/conflict').expect(409)).body.message).toBe('déjà pris');
  });

  it('GET /health/ready suit l’état de la base', async () => {
    query.mockResolvedValueOnce([]);
    expect((await get('/health/ready').expect(200)).body).toEqual({ status: 'ok' });
    query.mockRejectedValueOnce(new Error('password authentication failed'));
    expect((await get('/health/ready').expect(503)).body.message).toBe(UNAVAILABLE_MESSAGE);
  });
});
