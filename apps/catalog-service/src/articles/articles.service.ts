import { createEvent, EventTypes } from '@collector/contracts';
import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, type Repository } from 'typeorm';
import type { AuthenticatedUser } from '../auth/gateway-identity';
import { CategoriesService } from '../categories/categories.service';
import { EVENT_PUBLISHER, type EventPublisher } from '../events/event-publisher';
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
  private readonly logger = new Logger(ArticlesService.name);

  constructor(
    @InjectRepository(Article) private readonly articles: Repository<Article>,
    private readonly dataSource: DataSource,
    private readonly shops: ShopsService,
    private readonly categories: CategoriesService,
    @Inject(EVENT_PUBLISHER) private readonly events: EventPublisher,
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
   * 3. Article (statut SOUMIS) et prix initial enregistrés dans une même transaction.
   * 4. Événement article.submitted publié après la validation de la transaction.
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
      return saved;
    });

    await this.publishSubmitted(article);
    return toSubmittedArticle(article);
  }

  /**
   * L'article est déjà enregistré : un échec de publication est journalisé (avec
   * l'identifiant de l'article, pour une republication) sans annuler la soumission.
   * Limite connue : sans « outbox » transactionnelle, l'événement peut être perdu si le
   * broker est indisponible.
   */
  private async publishSubmitted(article: Article): Promise<void> {
    const event = createEvent(EventTypes.ARTICLE_SUBMITTED, SERVICE_NAME, {
      articleId: article.id,
      sellerId: article.sellerId,
      title: article.title,
      price: { amountInCents: article.priceCents, currency: 'EUR' },
    });
    try {
      await this.events.publish(event);
    } catch (error) {
      this.logger.error(
        `Événement ${event.type} non publié pour l'article ${article.id} : ${String(error)}`,
      );
    }
  }
}
