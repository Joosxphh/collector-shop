import type { ArticleSubmittedPayload } from '@collector/contracts';
import {
  isAbnormalPrice,
  isSuspiciousVariation,
  moderate,
  ModerationOutcome,
} from './moderation-rules';

const MEDIAN = 5_000;

const article = (overrides: Partial<ArticleSubmittedPayload> = {}): ArticleSubmittedPayload => ({
  articleId: '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f001',
  sellerId: 'vendeur-1',
  categoryId: '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f002',
  title: 'Affiche originale signée',
  description: 'x'.repeat(50),
  photoUrls: ['https://images.collector.test/affiche.jpg'],
  price: { amountInCents: 6_000, currency: 'EUR' },
  ...overrides,
});
const priced = (amountInCents: number) => article({ price: { amountInCents, currency: 'EUR' } });

describe('US-07 : Contrôle automatique de l’article (règles)', () => {
  it('US-07 Article conforme publié automatiquement', () => {
    expect(moderate(article(), MEDIAN)).toEqual({
      outcome: ModerationOutcome.APPROUVE,
      reasons: [],
    });
  });

  it('US-07 Prix anormal envoyé en revue manuelle', () => {
    // Étant donné une catégorie dont le prix médian est 50 €, quand l'article vaut 400 €
    expect(moderate(priced(40_000), MEDIAN)).toEqual({
      outcome: ModerationOutcome.EN_REVUE,
      reasons: ['PRIX_ANORMAL'],
    });
  });

  it('US-07 Article non conforme rejeté', () => {
    expect(moderate(article({ description: 'Dix lettre' }), MEDIAN)).toEqual({
      outcome: ModerationOutcome.REJETE,
      reasons: ['DESCRIPTION_TROP_COURTE'],
    });
  });

  describe('compléments', () => {
    it.each([
      ['49 caractères', 'x'.repeat(49), true],
      ['50 caractères', 'x'.repeat(50), false],
      ['complétée par des espaces', `${'x'.repeat(49)}     `, true],
      ['49 emojis (98 unités UTF-16)', '🎸'.repeat(49), true],
      ['vide', '', true],
    ])('description : %s', (_case, description, rejected) => {
      expect(moderate(article({ description }), null).reasons).toEqual(
        rejected ? ['DESCRIPTION_TROP_COURTE'] : [],
      );
    });

    it('rejette un article sans photo', () => {
      expect(moderate(article({ photoUrls: [] }), null).reasons).toEqual(['PHOTO_MANQUANTE']);
    });

    it.each([0, -100])('rejette un prix nul ou négatif (%i)', (amount) => {
      expect(moderate(priced(amount), MEDIAN).reasons).toEqual(['PRIX_INVALIDE']);
    });

    it('relève tous les motifs de rejet, qui l’emportent sur la mise en revue', () => {
      expect(moderate({ ...priced(40_000), description: 'Court', photoUrls: [] }, MEDIAN)).toEqual({
        outcome: ModerationOutcome.REJETE,
        reasons: ['DESCRIPTION_TROP_COURTE', 'PHOTO_MANQUANTE'],
      });
    });

    it.each([
      ['sous 3 fois la médiane', 14_999, MEDIAN, false],
      ['à 3 fois la médiane', 15_000, MEDIAN, true],
      ['sans médiane connue', 1_000_000, null, false],
    ])('prix %s', (_case, price, median, abnormal) => {
      expect(isAbnormalPrice(price, median)).toBe(abnormal);
    });
  });
});

describe('US-08 : Bloquer les coordonnées personnelles (règles)', () => {
  const REASON = 'COORDONNEES_PERSONNELLES';

  it.each([
    'Contactez-moi : jean.dupont@gmail.com',
    'Appelez le 06 12 34 56 78',
    'Tel +33612345678 pour négocier',
  ])('US-08 Détection de coordonnées : %s', (description) => {
    // Les exemples font moins de 50 caractères : les deux motifs sont relevés
    expect(moderate(article({ description }), MEDIAN)).toEqual({
      outcome: ModerationOutcome.REJETE,
      reasons: ['DESCRIPTION_TROP_COURTE', REASON],
    });
  });

  it('est le seul motif si l’annonce est conforme par ailleurs', () => {
    const description = `${'x'.repeat(50)} Appelez le 06 12 34 56 78`;
    expect(moderate(article({ description }), MEDIAN).reasons).toEqual([REASON]);
  });

  it('contrôle aussi le titre', () => {
    expect(moderate(article({ title: 'Affiche 0612345678' }), MEDIAN).reasons).toEqual([REASON]);
  });
});

describe('US-09 : Alerter la fraude (variation de prix)', () => {
  it.each([
    ['120 € -> 95 € (-21 %)', 12_000, 9_500, false],
    ['-50 %, égal au seuil', 10_000, 5_000, false],
    ['+50 %, égal au seuil', 10_000, 15_000, false],
    ['-50,01 %', 10_000, 4_999, true],
    ['+50,01 %', 10_000, 15_001, true],
    ['petit prix doublé', 1, 2, true],
  ])('%s', (_case, previous, next, suspicious) => {
    expect(isSuspiciousVariation(previous, next, 50)).toBe(suspicious);
  });
});
