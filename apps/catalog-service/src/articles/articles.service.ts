import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { ArticleStatus } from './article-status';
import { Article } from './article.entity';
import { type Page, type PublicArticleResponse, toPublicArticle } from './article.response';
import type { ListArticlesQuery } from './dto/list-articles.query';

@Injectable()
export class ArticlesService {
  constructor(@InjectRepository(Article) private readonly articles: Repository<Article>) {}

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
}
