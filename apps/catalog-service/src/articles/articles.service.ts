import type { AuthenticatedUser } from '@collector/auth';
import { createEvent, EventTypes } from '@collector/contracts';
import { enqueueEvent, OutboxRelay } from '@collector/messaging';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, type Repository } from 'typeorm';
import { CategoriesService } from '../categories/categories.service';
import { isUniqueViolation } from '../database/postgres-errors';
import { SERVICE_NAME } from '../service.constants';
import { Shop } from '../shops/shop.entity';
import { ShopsService } from '../shops/shops.service';
import { ArticleStatus } from './article-status';
import { Article } from './article.entity';
import {
  type Page,
  type SellerArticleResponse,
  type PublicArticleResponse,
  type SubmittedArticleResponse,
  toPublicArticle,
  toSellerArticle,
  toSubmittedArticle,
} from './article.response';
import type { CreateArticleDto } from './dto/create-article.dto';
import type { ListArticlesQuery } from './dto/list-articles.query';
import type { SellerArticlesQuery } from './dto/seller-articles.query';
import { PriceHistory } from './price-history.entity';

@Injectable()
export class ArticlesService {
  constructor(
    @InjectRepository(Article) private readonly articles: Repository<Article>,
    private readonly dataSource: DataSource,
    private readonly shops: ShopsService,
    private readonly categories: CategoriesService,
    private readonly outbox: OutboxRelay,
  ) {}

  /** Catalogue public (US-04) : articles PUBLIE uniquement, filtre par catégorie, paginé. */
  async listPublished(query: ListArticlesQuery): Promise<Page<PublicArticleResponse>> {
    const { page, limit, categoryId } = query;
    const [items, total] = await this.articles.findAndCount({
      where: { status: ArticleStatus.PUBLIE, ...(categoryId ? { categoryId } : {}) },
      // Ordre total (id en dernier) : pagination stable même à date de publication égale.
      relations: { shop: true },
      order: { publishedAt: 'DESC', createdAt: 'DESC', id: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      items: items.map(toPublicArticle),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  /** Articles du vendeur, tous statuts, les plus récents d'abord (espace vendeur). */
  async listMine(
    sellerId: string,
    query: SellerArticlesQuery,
  ): Promise<Page<SellerArticleResponse>> {
    const { page, limit, shopId } = query;
    const [items, total] = await this.articles.findAndCount({
      where: { sellerId, ...(shopId ? { shopId } : {}) },
      relations: { shop: true },
      order: { createdAt: 'DESC', id: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      items: items.map(toSellerArticle),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  /** Article publié ; 404 sinon (un article non publié n'est pas révélé). */
  async getPublished(id: string): Promise<PublicArticleResponse> {
    const article = await this.articles.findOne({
      where: { id, status: ArticleStatus.PUBLIE },
      relations: { shop: true },
    });
    if (!article) {
      throw new NotFoundException('Article introuvable');
    }
    return toPublicArticle(article);
  }

  /**
   * Soumission d'un article par le vendeur propriétaire de la boutique (US-06).
   *
   * 1. Contrôle de propriété de la boutique (404 si absente, 403 si elle n'est pas au vendeur).
   * 2. Catégorie existante (400 sinon).
   * 3. Article (statut SOUMIS), prix initial et événement article.submitted enregistrés dans
   *    une même transaction (outbox, ADR 0012) : l'événement existe si et seulement si
   *    l'article existe, même si RabbitMQ est indisponible à cet instant.
   * 4. Le relais de l'outbox publie l'événement (prévenu tout de suite après la validation).
   *
   * Avec une idempotencyKey, une soumission répétée renvoie l'article déjà créé, sans nouvel
   * événement. C'est l'index unique qui le garantit : si deux soumissions se croisent, la
   * seconde attend la validation de la première, puis relit son article.
   */
  async submit(
    user: AuthenticatedUser,
    dto: CreateArticleDto,
    idempotencyKey?: string,
  ): Promise<SubmittedArticleResponse> {
    if (idempotencyKey === undefined) {
      return this.create(user, dto, null);
    }
    const existing = await this.findSubmitted(user.id, idempotencyKey);
    if (existing) {
      return existing;
    }
    try {
      return await this.create(user, dto, idempotencyKey);
    } catch (error) {
      const winner = isUniqueViolation(error, 'uq_articles_idempotency_key')
        ? await this.findSubmitted(user.id, idempotencyKey)
        : null;
      if (!winner) {
        throw error;
      }
      return winner;
    }
  }

  private async findSubmitted(
    sellerId: string,
    idempotencyKey: string,
  ): Promise<SubmittedArticleResponse | null> {
    const article = await this.articles.findOne({
      where: { sellerId, idempotencyKey },
      relations: { shop: true },
    });
    return article && toSubmittedArticle(article);
  }

  private async create(
    user: AuthenticatedUser,
    dto: CreateArticleDto,
    idempotencyKey: string | null,
  ): Promise<SubmittedArticleResponse> {
    const shop = await this.shops.getOwnedShop(dto.shopId, user.id);
    if (!(await this.categories.exists(dto.categoryId))) {
      throw new BadRequestException(['categoryId : catégorie inconnue']);
    }

    const article = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(Article, {
          shopId: shop.id,
          sellerId: shop.sellerId,
          categoryId: dto.categoryId,
          title: dto.title,
          description: dto.description,
          priceCents: dto.priceCents,
          shippingCents: dto.shippingCents,
          photoUrls: dto.photoUrls,
          status: ArticleStatus.SOUMIS,
          publishedAt: null,
          idempotencyKey,
        }),
      );
      await manager.save(
        manager.create(PriceHistory, {
          articleId: saved.id,
          priceCents: saved.priceCents,
          shippingCents: saved.shippingCents,
        }),
      );
      await enqueueEvent(
        manager,
        createEvent(EventTypes.ARTICLE_SUBMITTED, SERVICE_NAME, {
          articleId: saved.id,
          sellerId: saved.sellerId,
          title: saved.title,
          description: saved.description,
          categoryId: saved.categoryId,
          photoUrls: saved.photoUrls,
          price: { amountInCents: saved.priceCents, currency: 'EUR' },
        }),
      );
      saved.shop = shop;
      return saved;
    });

    this.outbox.notify();
    return toSubmittedArticle(article);
  }

  /**
   * Changement de prix d'un article publié par son vendeur (US-09).
   *
   * 404 si l'article n'existe pas, 403 s'il est à un autre vendeur, 409 s'il n'est pas publié.
   * Prix, historique et événement article.price_changed sont enregistrés dans une même
   * transaction (outbox, ADR 0012). L'article est verrouillé : deux changements simultanés se
   * suivent, et chacun annonce le bon prix précédent. Un prix identique ne change rien.
   */
  async changePrice(
    user: AuthenticatedUser,
    id: string,
    priceCents: number,
  ): Promise<SubmittedArticleResponse> {
    const { article, changed } = await this.dataSource.transaction(async (manager) => {
      const article = await manager.findOne(Article, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!article) {
        throw new NotFoundException('Article introuvable');
      }
      if (article.sellerId !== user.id) {
        throw new ForbiddenException('Cet article ne vous appartient pas');
      }
      if (article.status !== ArticleStatus.PUBLIE) {
        throw new ConflictException('Seul le prix d’un article publié peut être modifié');
      }
      // Chargée à part : FOR UPDATE ne s'applique pas au côté facultatif d'une jointure.
      article.shop = (await manager.findOneBy(Shop, { id: article.shopId })) ?? undefined;
      const previousCents = article.priceCents;
      if (previousCents === priceCents) {
        return { article, changed: false };
      }

      article.priceCents = priceCents;
      await manager.save(article);
      await manager.save(
        manager.create(PriceHistory, {
          articleId: article.id,
          priceCents,
          shippingCents: article.shippingCents,
        }),
      );
      await enqueueEvent(
        manager,
        createEvent(EventTypes.ARTICLE_PRICE_CHANGED, SERVICE_NAME, {
          articleId: article.id,
          sellerId: article.sellerId,
          title: article.title,
          previousPrice: { amountInCents: previousCents, currency: 'EUR' },
          newPrice: { amountInCents: priceCents, currency: 'EUR' },
        }),
      );
      return { article, changed: true };
    });

    if (changed) {
      this.outbox.notify();
    }
    return toSubmittedArticle(article);
  }
}
