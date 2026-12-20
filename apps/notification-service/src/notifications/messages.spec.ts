import type { Money } from '@collector/contracts';
import { emailContent, formatEuros, newArticleContent } from './messages';

const euros = (amountInCents: number): Money => ({ amountInCents, currency: 'EUR' });

it.each([
  [12_000, '120 €'],
  [9_550, '95,50 €'],
  [5, '0,05 €'],
  [125_000, '1 250 €'],
  [100_000_000, '1 000 000 €'],
])('formatEuros : %d centimes -> %s', (cents, text) => {
  expect(formatEuros(euros(cents))).toBe(text);
});

it('US-11 : texte de la notification et de l’email d’un nouvel article', () => {
  const content = newArticleContent({ articleId: 'a1', title: 'K7 V2000', price: euros(1_500) });

  expect(content).toEqual({
    type: 'NOUVEL_ARTICLE',
    articleId: 'a1',
    articleTitle: 'K7 V2000',
    message: 'Nouvel article à 15 € dans une catégorie que vous suivez',
  });
  const { subject, body } = emailContent(content);
  expect(subject).toBe('Nouvel article : K7 V2000');
  expect(body).toContain('K7 V2000\nNouvel article à 15 € dans une catégorie que vous suivez.');
});
