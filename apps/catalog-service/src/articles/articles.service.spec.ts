import { OutboxEvent, type OutboxRelay } from '@collector/messaging';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { type DataSource, type EntityManager, QueryFailedError, type Repository } from 'typeorm';
import type { CategoriesService } from '../categories/categories.service';
import { Shop } from '../shops/shop.entity';
import type { ShopsService } from '../shops/shops.service';
import { ArticleStatus } from './article-status';
import { Article } from './article.entity';
import { ArticlesService } from './articles.service';
import type { CreateArticleDto } from './dto/create-article.dto';
import { PriceHistory } from './price-history.entity';

describe('ArticlesService', () => {
  let repository: jest.Mocked<Pick<Repository<Article>, 'findAndCount' | 'findOne'>>;
  let saved: object[];
  let dataSource: Pick<DataSource, 'transaction'>;
  let shops: jest.Mocked<Pick<ShopsService, 'getOwnedShop'>>;
  let categories: jest.Mocked<Pick<CategoriesService, 'exists'>>;
  let outboxed: Array<Pick<OutboxEvent, 'id' | 'type' | 'envelope'>>;
  let relay: jest.Mocked<Pick<OutboxRelay, 'notify'>>;
  let stored: Article | null;
  let service: ArticlesService;

  beforeEach(() => {
    repository = { findAndCount: jest.fn(), findOne: jest.fn() } as never;
    saved = [];
    stored = null;
    outboxed = [];
    // Transaction simulée : enregistre ce qui est sauvegardé, crée l'id comme @BeforeInsert.
    const manager = {
      findOne: jest.fn(async () => stored),
      findOneBy: jest.fn(async () =>
        Object.assign(new Shop(), { id: 'shop-1', name: 'Vintage 80s' }),
      ),
      create: (entity: new () => object, data: object) => Object.assign(new entity(), data),
      save: jest.fn(async (entity: Article | PriceHistory) => {
        entity.assignId();
        saved.push(entity);
        return entity;
      }),
      insert: jest.fn(async (target: unknown, row: (typeof outboxed)[number]) => {
        expect(target).toBe(OutboxEvent);
        outboxed.push(row);
      }),
    } as unknown as EntityManager;
    dataSource = {
      transaction: jest.fn((work: (m: EntityManager) => Promise<unknown>) => work(manager)),
    } as never;
    shops = { getOwnedShop: jest.fn() };
    categories = { exists: jest.fn().mockResolvedValue(true) };
    relay = { notify: jest.fn() };
    service = new ArticlesService(
      repository as unknown as Repository<Article>,
      dataSource as DataSource,
      shops as unknown as ShopsService,
      categories as unknown as CategoriesService,
      relay as unknown as OutboxRelay,
    );
  });

  describe('lecture publique (US-04)', () => {
    it('ne cherche que les articles PUBLIE, avec décalage et taille de page', async () => {
      repository.findAndCount.mockResolvedValue([[], 0]);
      await service.listPublished({ page: 3, limit: 20 });
      expect(repository.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: ArticleStatus.PUBLIE }, skip: 40, take: 20 }),
      );
    });

    it('ajoute le filtre de catégorie s’il est fourni', async () => {
      repository.findAndCount.mockResolvedValue([[], 0]);
      await service.listPublished({ page: 1, limit: 20, categoryId: 'cat-1' });
      expect(repository.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: ArticleStatus.PUBLIE, categoryId: 'cat-1' } }),
      );
    });

    it.each([
      [0, 0],
      [1, 1],
      [20, 1],
      [21, 2],
      [45, 3],
    ])('calcule le nombre de pages (%i articles -> %i pages)', async (total, pages) => {
      repository.findAndCount.mockResolvedValue([[], total]);
      expect((await service.listPublished({ page: 1, limit: 20 })).totalPages).toBe(pages);
    });

    it('expose une vue publique sans statut ni vendeur', async () => {
      const article = Object.assign(new Article(), {
        id: 'a1',
        sellerId: 'vendeur-1',
        status: ArticleStatus.PUBLIE,
        priceCents: 12000,
      });
      repository.findAndCount.mockResolvedValue([[article], 1]);
      const { items } = await service.listPublished({ page: 1, limit: 20 });
      expect(items[0]).toMatchObject({ id: 'a1', priceCents: 12000, currency: 'EUR' });
      expect(items[0]).not.toHaveProperty('sellerId');
      expect(items[0]).not.toHaveProperty('status');
    });

    it('renvoie 404 pour un article non publié ou absent', async () => {
      repository.findOne.mockResolvedValue(null);
      await expect(service.getPublished('a1')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.getPublished('a1')).rejects.toThrow(/introuvable/);
      expect(repository.findOne).toHaveBeenCalledWith({
        where: { id: 'a1', status: ArticleStatus.PUBLIE },
        relations: { shop: true },
      });
    });
  });

  describe('soumission (US-06)', () => {
    const seller = { id: 'vendeur-1', roles: ['vendeur'] };
    const dto: CreateArticleDto = {
      shopId: 'shop-1',
      categoryId: 'cat-1',
      title: 'Poster dédicacé',
      description: 'Affiche originale signée',
      priceCents: 12000,
      shippingCents: 800,
      photoUrls: ['https://images.collector.test/1.jpg', 'https://images.collector.test/2.jpg'],
    };

    beforeEach(() => {
      shops.getOwnedShop.mockResolvedValue(
        Object.assign(new Shop(), { id: 'shop-1', sellerId: 'vendeur-1' }),
      );
    });

    describe('clé d’idempotence (COL-35)', () => {
      const existing = Object.assign(new Article(), {
        id: 'a-existant',
        sellerId: 'vendeur-1',
        status: ArticleStatus.PUBLIE,
        shop: Object.assign(new Shop(), { name: 'Vintage 80s' }),
      });
      const violation = (constraint: string) =>
        new QueryFailedError(
          'INSERT',
          [],
          Object.assign(new Error('doublon'), { code: '23505', constraint }),
        );
      const failWith = (error: Error) =>
        jest.mocked(dataSource.transaction).mockRejectedValue(error);

      it('enregistre la clé avec l’article, null sans clé', async () => {
        repository.findOne.mockResolvedValue(null);
        await service.submit(seller, dto, 'cle-1');
        expect(repository.findOne).toHaveBeenCalledWith({
          where: { sellerId: 'vendeur-1', idempotencyKey: 'cle-1' },
          relations: { shop: true },
        });
        expect(saved[0]).toMatchObject({ idempotencyKey: 'cle-1' });

        saved.length = 0;
        repository.findOne.mockClear();
        await service.submit(seller, dto);
        expect(saved[0]).toMatchObject({ idempotencyKey: null });
        expect(repository.findOne).not.toHaveBeenCalled();
      });

      it('renvoie l’article déjà créé sans rien enregistrer ni publier', async () => {
        repository.findOne.mockResolvedValue(existing);
        expect(await service.submit(seller, dto, 'cle-1')).toMatchObject({
          id: 'a-existant',
          shopName: 'Vintage 80s',
        });
        expect(dataSource.transaction).not.toHaveBeenCalled();
        expect(relay.notify).not.toHaveBeenCalled();
      });

      it('renvoie l’article de la soumission concurrente arrivée la première', async () => {
        repository.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
        failWith(violation('uq_articles_idempotency_key'));
        expect(await service.submit(seller, dto, 'cle-1')).toMatchObject({ id: 'a-existant' });
      });

      it('transmet toute autre erreur telle quelle', async () => {
        repository.findOne.mockResolvedValueOnce(null).mockResolvedValue(existing);
        const other = violation('pk_articles');
        failWith(other);
        await expect(service.submit(seller, dto, 'cle-1')).rejects.toBe(other);

        // Violation de la clé, mais article introuvable (supprimé entre-temps).
        const orphan = violation('uq_articles_idempotency_key');
        repository.findOne.mockReset().mockResolvedValue(null);
        failWith(orphan);
        await expect(service.submit(seller, dto, 'cle-1')).rejects.toBe(orphan);
      });
    });

    it('enregistre l’article au statut SOUMIS et son prix initial dans une transaction', async () => {
      const result = await service.submit(seller, dto);

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(saved[0]).toBeInstanceOf(Article);
      expect(saved[0]).toMatchObject({
        shopId: 'shop-1',
        sellerId: 'vendeur-1',
        status: ArticleStatus.SOUMIS,
        priceCents: 12000,
        shippingCents: 800,
      });
      expect(saved[1]).toBeInstanceOf(PriceHistory);
      expect(saved[1]).toMatchObject({
        articleId: result.id,
        priceCents: 12000,
        shippingCents: 800,
      });
      expect(result).toMatchObject({ status: ArticleStatus.SOUMIS, sellerId: 'vendeur-1' });
    });

    it('enregistre article.submitted dans l’outbox, dans la transaction, puis prévient le relais', async () => {
      const result = await service.submit(seller, dto);

      expect(outboxed).toHaveLength(1);
      const [row] = outboxed;
      expect(row.id).toBe(row.envelope.eventId);
      expect(row.type).toBe('article.submitted');
      expect(row.envelope).toEqual(
        expect.objectContaining({
          type: 'article.submitted',
          source: 'catalog-service',
          version: 1,
          payload: {
            articleId: result.id,
            sellerId: 'vendeur-1',
            title: 'Poster dédicacé',
            description: dto.description,
            categoryId: dto.categoryId,
            photoUrls: dto.photoUrls,
            price: { amountInCents: 12000, currency: 'EUR' },
          },
        }),
      );
      expect(relay.notify).toHaveBeenCalledTimes(1);
    });

    it('ne prévient pas le relais si la transaction échoue', async () => {
      (dataSource.transaction as jest.Mock).mockRejectedValueOnce(new Error('base indisponible'));
      await expect(service.submit(seller, dto)).rejects.toThrow('base indisponible');
      expect(relay.notify).not.toHaveBeenCalled();
    });

    it('vérifie la propriété avec l’identité du vendeur connecté', async () => {
      await service.submit(seller, dto);
      expect(shops.getOwnedShop).toHaveBeenCalledWith('shop-1', 'vendeur-1');
    });

    it('n’enregistre ni ne publie rien si la boutique n’est pas au vendeur (403)', async () => {
      shops.getOwnedShop.mockRejectedValue(new ForbiddenException());
      await expect(service.submit(seller, dto)).rejects.toBeInstanceOf(ForbiddenException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
      expect(outboxed).toHaveLength(0);
    });

    it('renvoie 400 si la catégorie n’existe pas, sans rien enregistrer ni publier', async () => {
      categories.exists.mockResolvedValue(false);
      await expect(service.submit(seller, dto)).rejects.toBeInstanceOf(BadRequestException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
      expect(outboxed).toHaveLength(0);
    });
  });

  describe('changement de prix (US-09)', () => {
    const seller = { id: 'vendeur-1', roles: ['vendeur'] };

    beforeEach(() => {
      stored = Object.assign(new Article(), {
        id: 'a1',
        sellerId: 'vendeur-1',
        title: 'Figurine Star Wars 1978',
        status: ArticleStatus.PUBLIE,
        priceCents: 12_000,
        shippingCents: 800,
      });
    });

    it('enregistre le prix, l’historique et l’événement dans une transaction', async () => {
      const result = await service.changePrice(seller, 'a1', 9_500);

      expect(result).toMatchObject({ id: 'a1', priceCents: 9_500 });
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(saved).toEqual([
        stored,
        expect.objectContaining({ articleId: 'a1', priceCents: 9_500, shippingCents: 800 }),
      ]);
      expect(outboxed.map(({ envelope }) => envelope)).toEqual([
        expect.objectContaining({
          type: 'article.price_changed',
          payload: {
            articleId: 'a1',
            sellerId: 'vendeur-1',
            title: 'Figurine Star Wars 1978',
            previousPrice: { amountInCents: 12_000, currency: 'EUR' },
            newPrice: { amountInCents: 9_500, currency: 'EUR' },
          },
        }),
      ]);
      expect(relay.notify).toHaveBeenCalledTimes(1);
    });

    it('n’enregistre ni ne publie rien si le prix est identique', async () => {
      expect(await service.changePrice(seller, 'a1', 12_000)).toMatchObject({ priceCents: 12_000 });
      expect(saved).toEqual([]);
      expect(outboxed).toEqual([]);
      expect(relay.notify).not.toHaveBeenCalled();
    });

    it.each([
      ['404 si l’article n’existe pas', () => (stored = null), NotFoundException, /introuvable/],
      [
        '403 s’il est à un autre vendeur',
        () => Object.assign(stored as Article, { sellerId: 'vendeur-2' }),
        ForbiddenException,
        /appartient pas/,
      ],
      [
        '409 s’il n’est pas publié',
        () => Object.assign(stored as Article, { status: ArticleStatus.EN_REVUE }),
        ConflictException,
        /publié/,
      ],
    ])(
      'renvoie %s, en l’expliquant, sans rien enregistrer',
      async (_case, arrange, error, message) => {
        arrange();
        const change = service.changePrice(seller, 'a1', 9_500);
        await expect(change).rejects.toBeInstanceOf(error);
        await expect(change).rejects.toThrow(message);
        expect(saved).toEqual([]);
        expect(outboxed).toEqual([]);
      },
    );
  });
});
