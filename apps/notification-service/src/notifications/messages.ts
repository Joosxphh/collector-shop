import type { Money } from '@collector/contracts';
import { NotificationType } from './notification.entity';

/** Texte d'une notification, commun à l'application et à l'email. */
export interface NotificationContent {
  type: NotificationType;
  articleId: string;
  articleTitle: string;
  message: string;
}

export function newArticleContent(article: {
  articleId: string;
  title: string;
  price: Money;
}): NotificationContent {
  return {
    type: NotificationType.NOUVEL_ARTICLE,
    articleId: article.articleId,
    articleTitle: article.title,
    message: `Nouvel article à ${formatEuros(article.price)} dans une catégorie que vous suivez`,
  };
}

/** « Prix en baisse : 120 € → 95 € », ou « Prix en hausse » (US-12). */
export function priceChangeContent(change: {
  articleId: string;
  title: string;
  previousPrice: Money;
  newPrice: Money;
}): NotificationContent {
  const { previousPrice, newPrice } = change;
  const trend = newPrice.amountInCents < previousPrice.amountInCents ? 'baisse' : 'hausse';
  return {
    type: NotificationType.CHANGEMENT_PRIX,
    articleId: change.articleId,
    articleTitle: change.title,
    message: `Prix en ${trend} : ${formatEuros(previousPrice)} → ${formatEuros(newPrice)}`,
  };
}

/** Montant en euros, sans centimes s'ils sont nuls : « 120 € », « 95,50 € », « 1 250 € ». */
export function formatEuros({ amountInCents }: Money): string {
  const digits = amountInCents % 100 === 0 ? 0 : 2;
  return (
    new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
      .format(amountInCents / 100)
      // Espaces insécables remplacées : le texte s'affiche et se recherche partout à l'identique.
      .replace(/\s/g, ' ')
  );
}

const EMAIL_SUBJECTS: Record<NotificationType, string> = {
  [NotificationType.NOUVEL_ARTICLE]: 'Nouvel article',
  [NotificationType.CHANGEMENT_PRIX]: 'Changement de prix',
};

export function emailContent(content: NotificationContent): { subject: string; body: string } {
  return {
    subject: `${EMAIL_SUBJECTS[content.type]} : ${content.articleTitle}`,
    body: [
      'Bonjour,',
      '',
      content.articleTitle,
      `${content.message}.`,
      '',
      'Pour ne plus recevoir ces emails, modifiez vos préférences de notification sur Collector.shop.',
    ].join('\n'),
  };
}
