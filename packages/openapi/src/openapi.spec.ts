import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Controller, Get, Injectable, Module, Param, Post } from '@nestjs/common';
import { writeOpenApiDocument } from './openapi';

/** Fournisseur qui échouerait s'il était instancié (base de données indisponible). */
@Injectable()
class UnavailableDatabase {
  constructor() {
    throw new Error('base de données indisponible');
  }
}

@Controller('articles')
class ArticlesController {
  constructor(private readonly database: UnavailableDatabase) {}

  @Get(':id')
  get(@Param('id') id: string): string {
    return id;
  }

  @Post()
  submit(): void {
    return undefined;
  }
}

@Module({ controllers: [ArticlesController], providers: [UnavailableDatabase] })
class TestModule {}

describe('writeOpenApiDocument', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'openapi-'));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('écrit le document sans instancier les fournisseurs', async () => {
    const file = await writeOpenApiDocument(
      TestModule,
      { service: 'test-service', prefix: '/api/test' },
      directory,
    );

    expect(file).toBe(path.join(directory, 'test-service.openapi.json'));
    const document = JSON.parse(readFileSync(file, 'utf8'));
    expect(document.info.title).toBe('test-service');
    expect(document.servers).toEqual([
      { url: '/api/test', description: 'Gateway (préfixe du service)' },
    ]);
    expect(Object.keys(document.paths)).toEqual(['/articles/{id}', '/articles']);
    expect(document.paths['/articles'].post).toBeDefined();
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(document.components.securitySchemes.bearer).toMatchObject({ scheme: 'bearer' });
  });
});
