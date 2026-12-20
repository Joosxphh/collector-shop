import { createEvent, EventTypes } from '@collector/contracts';
import { OutboxEvent, type OutboxRelay, UnprocessableMessageError } from '@collector/messaging';
import type { DataSource, EntityManager } from 'typeorm';
import { ArticleStatus } from '../articles/article-status';
import { Article } from '../articles/article.entity';
import { ModerationResultsService } from './moderation-results.service';

const ARTICLE_ID = '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f001';

const approved = createEvent(
  EventTypes.ARTICLE_APPROVED,
  'moderation-service',
  { articleId: ARTICLE_ID, moderatorId: 'mod-1' },
  { correlationId: 'corr-1' },
);
const rejected = createEvent(EventTypes.ARTICLE_REJECTED, 'moderation-service', {
  articleId: ARTICLE_ID,
  moderatorId: 'mod-2',
  reasons: ['PHOTO_MANQUANTE'],
});
const reviewRequired = createEvent(EventTypes.ARTICLE_REVIEW_REQUIRED, 'moderation-service', {
  articleId: ARTICLE_ID,
  reasons: ['PRIX_ANORMAL'],
});

describe('ModerationResultsService', () => {
  let article: Article | null;
  let manager: { findOne: jest.Mock; save: jest.Mock; insert: jest.Mock };
  let relay: jest.Mocked<Pick<OutboxRelay, 'notify'>>;
  let service: ModerationResultsService;

  beforeEach(() => {
    article = Object.assign(new Article(), {
      id: ARTICLE_ID,
      sellerId: 'vendeur-1',
      title: 'Affiche signée',
      categoryId: 'categorie-1',
      priceCents: 5_000,
      status: ArticleStatus.SOUMIS,
      publishedAt: null,
      moderatedAt: null,
      moderatorId: null,
      rejectionReasons: null,
    });
    manager = {
      findOne: jest.fn(async () => article),
      save: jest.fn(async (entity: Article) => entity),
      insert: jest.fn(async () => undefined),
    };
    const dataSource = {
      transaction: (work: (m: EntityManager) => Promise<unknown>) =>
        work(manager as unknown as EntityManager),
    } as unknown as DataSource;
    relay = { notify: jest.fn() };
    service = new ModerationResultsService(dataSource, relay as unknown as OutboxRelay);
  });

  it('verrouille l’article avant de décider', async () => {
    await service.apply(approved);
    expect(manager.findOne).toHaveBeenCalledWith(Article, {
      where: { id: ARTICLE_ID },
      lock: { mode: 'pessimistic_write' },
    });
  });

  it('publie un article approuvé et enregistre article.published dans l’outbox', async () => {
    expect(await service.apply(approved)).toBe('apply');

    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ArticleStatus.PUBLIE,
        publishedAt: expect.any(Date),
        moderatedAt: expect.any(Date),
        moderatorId: 'mod-1',
        rejectionReasons: null,
      }),
    );
    expect(manager.insert).toHaveBeenCalledTimes(1);
    const [target, row] = manager.insert.mock.calls[0] as [unknown, OutboxEvent];
    expect(target).toBe(OutboxEvent);
    expect(row.type).toBe('article.published');
    expect(row.envelope).toMatchObject({
      source: 'catalog-service',
      correlationId: 'corr-1',
      payload: {
        articleId: ARTICLE_ID,
        sellerId: 'vendeur-1',
        title: 'Affiche signée',
        categoryId: 'categorie-1',
        price: { amountInCents: 5_000, currency: 'EUR' },
        publishedAt: article?.publishedAt?.toISOString(),
      },
    });
    expect(relay.notify).toHaveBeenCalledTimes(1);
  });

  it('reprend l’eventId de la décision comme corrélation à défaut de correlationId', async () => {
    const withoutCorrelation = { ...approved };
    delete withoutCorrelation.correlationId;
    await service.apply(withoutCorrelation);
    const [, row] = manager.insert.mock.calls[0] as [unknown, OutboxEvent];
    expect(row.envelope.correlationId).toBe(approved.eventId);
  });

  it('rejette un article avec ses motifs, sans événement', async () => {
    expect(await service.apply(rejected)).toBe('apply');

    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ArticleStatus.REJETE,
        publishedAt: null,
        moderatorId: 'mod-2',
        rejectionReasons: ['PHOTO_MANQUANTE'],
      }),
    );
    expect(manager.insert).not.toHaveBeenCalled();
    expect(relay.notify).not.toHaveBeenCalled();
  });

  it('met un article en revue, sans décision ni événement', async () => {
    expect(await service.apply(reviewRequired)).toBe('apply');

    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ArticleStatus.EN_REVUE,
        publishedAt: null,
        moderatedAt: null,
        moderatorId: null,
        rejectionReasons: null,
      }),
    );
    expect(manager.insert).not.toHaveBeenCalled();
  });

  it('ignore une décision déjà appliquée (doublon) : rien n’est modifié ni publié', async () => {
    article!.status = ArticleStatus.PUBLIE;
    expect(await service.apply(approved)).toBe('already-applied');
    expect(manager.save).not.toHaveBeenCalled();
    expect(manager.insert).not.toHaveBeenCalled();
    expect(relay.notify).not.toHaveBeenCalled();
  });

  it('refuse une décision contraire à celle déjà appliquée', async () => {
    article!.status = ArticleStatus.PUBLIE;
    await expect(service.apply(rejected)).rejects.toThrow(UnprocessableMessageError);
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('refuse une décision sur un article inconnu', async () => {
    article = null;
    await expect(service.apply(approved)).rejects.toThrow(
      new UnprocessableMessageError(`article ${ARTICLE_ID} introuvable`),
    );
  });
});
