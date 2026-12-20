import { type CollectorEvent, EventTypes } from '@collector/contracts';
import { invalid, isMoney, isText, isUuid, parseEnvelope } from '@collector/messaging';

export type ArticlePublished = CollectorEvent<typeof EventTypes.ARTICLE_PUBLISHED>;

/** Valide un message article.published reçu du catalogue. */
export function parseArticlePublished(content: Buffer): ArticlePublished {
  const event = parseEnvelope(content, [EventTypes.ARTICLE_PUBLISHED]);
  const { articleId, sellerId, title, categoryId, price, publishedAt } = event.payload;
  if (!isUuid(event.eventId)) {
    invalid('eventId doit être un UUID');
  }
  if (!isUuid(articleId) || !isUuid(categoryId)) {
    invalid('payload.articleId et payload.categoryId doivent être des UUID');
  }
  if (!isText(sellerId) || !isText(title) || !isText(publishedAt)) {
    invalid('payload.sellerId, payload.title et payload.publishedAt sont obligatoires');
  }
  if (!isMoney(price)) {
    invalid('payload.price doit être un montant entier en centimes d’euro');
  }
  return { ...event, payload: { articleId, sellerId, title, categoryId, price, publishedAt } };
}
