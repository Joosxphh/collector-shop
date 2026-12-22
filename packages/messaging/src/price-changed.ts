import { type CollectorEvent, EventTypes } from '@collector/contracts';
import { invalid, isMoney, isText, isUuid, type ParsedEnvelope } from './event-parser';

export type ArticlePriceChanged = CollectorEvent<typeof EventTypes.ARTICLE_PRICE_CHANGED>;

/**
 * Valide le payload de article.price_changed, reçu par plusieurs services : les deux prix
 * doivent être strictement positifs.
 */
export function parsePriceChanged(
  event: ParsedEnvelope<typeof EventTypes.ARTICLE_PRICE_CHANGED>,
): ArticlePriceChanged {
  const { articleId, sellerId, title, previousPrice, newPrice } = event.payload;
  if (!isUuid(event.eventId) || Number.isNaN(Date.parse(event.occurredAt))) {
    invalid('eventId doit être un UUID et occurredAt une date');
  }
  if (!isUuid(articleId)) {
    invalid('payload.articleId doit être un UUID');
  }
  if (!isText(sellerId) || !isText(title)) {
    invalid('payload.sellerId et payload.title sont obligatoires');
  }
  if (!isMoney(previousPrice) || previousPrice.amountInCents <= 0) {
    invalid('payload.previousPrice doit être un montant strictement positif');
  }
  if (!isMoney(newPrice) || newPrice.amountInCents <= 0) {
    invalid('payload.newPrice doit être un montant strictement positif');
  }
  return { ...event, payload: { articleId, sellerId, title, previousPrice, newPrice } };
}
