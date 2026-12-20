import { type CollectorEvent, EventTypes } from '@collector/contracts';
import { invalid, isRecord, isText, isUuid, parseEnvelope } from '@collector/messaging';

export type ArticleSubmitted = CollectorEvent<typeof EventTypes.ARTICLE_SUBMITTED>;

/** Bornes d'un integer PostgreSQL. */
const MAX_INTEGER = 2 ** 31 - 1;

/**
 * Lit et valide article.submitted. Seule la forme est contrôlée ici : une description vide,
 * une liste de photos vide ou un prix négatif sont des messages valides, que les règles de
 * modération rejetteront avec un motif.
 */
export function parseArticleSubmitted(content: Buffer): ArticleSubmitted {
  const event = parseEnvelope(content, [EventTypes.ARTICLE_SUBMITTED]);
  const { articleId, sellerId, categoryId, title, description, photoUrls, price } = event.payload;
  if (!isUuid(event.eventId)) {
    invalid('eventId doit être un UUID');
  }
  if (!isUuid(articleId) || !isUuid(categoryId)) {
    invalid('payload.articleId et payload.categoryId doivent être des UUID');
  }
  if (!isText(sellerId)) {
    invalid('payload.sellerId est obligatoire');
  }
  if (typeof title !== 'string' || typeof description !== 'string') {
    invalid('payload.title et payload.description doivent être des chaînes');
  }
  if (!Array.isArray(photoUrls) || !photoUrls.every((url) => typeof url === 'string')) {
    invalid('payload.photoUrls doit être une liste de chaînes');
  }
  if (!isRecord(price) || price.currency !== 'EUR' || !isInteger(price.amountInCents)) {
    invalid('payload.price doit être un montant entier en centimes d’euro');
  }
  return {
    ...event,
    payload: {
      articleId,
      sellerId,
      categoryId,
      title,
      description,
      photoUrls,
      price: { amountInCents: price.amountInCents, currency: 'EUR' },
    },
  };
}

function isInteger(value: unknown): value is number {
  return Number.isInteger(value) && Math.abs(value as number) <= MAX_INTEGER;
}
