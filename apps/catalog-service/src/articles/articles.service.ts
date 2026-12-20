import { createEvent, EventTypes } from '@collector/contracts';
import { enqueueEvent, OutboxRelay } from '@collector/messaging';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, type Repository } from 'typeorm';
import type { AuthenticatedUser } from '../auth/gateway-identity';
import { CategoriesService } from '../categories/categories.service';
import { SERVICE_NAME } from '../service.constants';
import { ShopsService } from '../shops/shops.service';
import { ArticleStatus } from './article-status';
import { Article } from './article.entity';
import {
  type Page,
  type PublicArticleResponse,
  type SubmittedArticleResponse,
  toPublicArticle,
  toSubmittedArticle,
} from './article.response';
import type { CreateArticleDto } from './dto/create-article.dto';
import type { ListArticlesQuery } from './dto/list-articles.query';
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

  /** Article publié ; 404 sinon (un article non publié n'est pas révélé). */
  async getPublished(id: string): Promise<PublicArticleResponse> {
    const article = await this.articles.findOneBy({ id, status: ArticleStatus.PUBLIE });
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
   */
  async submit(user: AuthenticatedUser, dto: CreateArticleDto): Promise<SubmittedArticleResponse> {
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
      return saved;
    });

    this.outbox.notify();
    return toSubmittedArticle(article);
  }
}
