import { type ArticleSubmittedPayload, RejectionReasons } from '@collector/contracts';
import fc from 'fast-check';
import {
  isAbnormalPrice,
  isSuspiciousVariation,
  moderate,
  ModerationOutcome,
} from './moderation-rules';

/**
 * COL-33 : propriétés des règles de modération (docs/tests/proprietes.md).
 * En cas d'échec, fast-check affiche la graine et le contre-exemple réduit : rejouer avec
 * { seed, path }, puis conserver le contre-exemple dans les tests d'exemple.
 */
const RUNS = { numRuns: 2_000 };

const MAX_PRICE_CENTS = 2_147_483_647; // colonnes integer de PostgreSQL

const reasonsFor = (description: string) => moderate(article(description), null).reasons;

const article = (description: string): ArticleSubmittedPayload => ({
  articleId: '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f001',
  sellerId: 'vendeur-1',
  categoryId: '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f002',
  title: 'Affiche originale signée',
  description,
  photoUrls: ['https://images.collector.test/affiche.jpg'],
  price: { amountInCents: 6_000, currency: 'EUR' },
});

/** Fin de description commune : garantit les 50 caractères, le reste est généré et réductible. */
const FILLER = 'Affiche de concert en très bon état, conservée à plat.';

/** Mots d'annonce plausibles (dates, dimensions, unités) et texte Unicode quelconque. */
const word = fc.oneof(
  fc.constantFrom('tirage', '1984', '60', 'x', '80', 'cm', 'm²', 'n°', '(rare)', 'été', '3,5'),
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 6 }),
);

/** Description que la modération approuve telle quelle. */
const validDescription = fc
  .array(word, { maxLength: 10 })
  .map((words) => [...words, FILLER].join(' '))
  .filter((text) => moderate(article(text), null).outcome === ModerationOutcome.APPROUVE);

/** Insère un texte à une position aléatoire, entre deux caractères acceptés par `allowed`. */
const insertedIn = (
  inserted: fc.Arbitrary<string>,
  allowed: (before: string, after: string) => boolean = () => true,
) =>
  fc.tuple(validDescription, inserted, fc.nat()).map(([text, value, random]) => {
    const chars = Array.from(text);
    const positions = [...chars.keys(), chars.length].filter((i) =>
      allowed(chars[i - 1] ?? '', chars[i] ?? ''),
    );
    const position = positions[random % positions.length];
    return [...chars.slice(0, position), value, ...chars.slice(position)].join('');
  });

const digits = (length: number) =>
  fc
    .array(fc.integer({ min: 0, max: 9 }), { minLength: length, maxLength: length })
    .map((values) => values.join(''));

/** Numéro français (01 à 09, ou +33) : quatre paires, un séparateur tiré pour chaque intervalle. */
const frenchPhone = fc
  .record({
    international: fc.boolean(),
    operator: fc.integer({ min: 1, max: 9 }),
    pairs: fc.array(digits(2), { minLength: 4, maxLength: 4 }),
    separators: fc.array(fc.constantFrom('', ' ', '.', '-'), { minLength: 5, maxLength: 5 }),
  })
  .map(({ international, operator, pairs, separators }) => {
    const prefix = international ? `+33${separators[4]}${operator}` : `0${operator}`;
    return prefix + pairs.map((pair, i) => separators[i] + pair).join('');
  });

// Accolé à un autre chiffre, ce n'est plus un numéro de téléphone mais un nombre plus long
// (code-barres, référence) : ces positions sont exclues.
const isDigit = (char: string) => /^\p{Nd}$/u.test(char);
const notNextToADigit = (before: string, after: string) => !isDigit(before) && !isDigit(after);

describe('COL-33 : propriétés du motif COORDONNEES_PERSONNELLES', () => {
  const REASON = RejectionReasons.COORDONNEES_PERSONNELLES;

  it('un numéro français inséré dans une description valide est toujours rejeté', () => {
    fc.assert(
      fc.property(insertedIn(frenchPhone, notNextToADigit), (description) => {
        expect(reasonsFor(description)).toContain(REASON);
      }),
      RUNS,
    );
  });

  it('un email inséré dans une description valide est toujours rejeté', () => {
    fc.assert(
      fc.property(insertedIn(fc.emailAddress()), (description) => {
        expect(reasonsFor(description)).toContain(REASON);
      }),
      RUNS,
    );
  });

  it('une description sans chiffre ni @ n’est jamais rejetée pour ce motif', () => {
    const text = fc
      .array(
        fc.oneof(
          fc.string({ unit: 'grapheme', maxLength: 10 }),
          fc.constantFrom(' ', '.', '-', '/', '+', '(', ')', 'gmail.com', 'téléphone', 'arobase'),
        ),
        { maxLength: 40 },
      )
      // Chiffres et @ sous toutes leurs formes Unicode (pleine chasse, exposants…).
      .map((parts) => parts.join('').replace(/[\p{N}@＠﹫]/gu, ''));
    fc.assert(
      fc.property(text, (description) => {
        expect(reasonsFor(description)).not.toContain(REASON);
      }),
      RUNS,
    );
  });
});

describe('COL-33 : propriétés de la variation de prix', () => {
  const price = fc.integer({ min: 1, max: MAX_PRICE_CENTS });

  it('hausse et baisse du même pourcentage donnent la même décision', () => {
    // Écart d'au plus 100 % : un prix ne peut pas baisser davantage.
    const change = price.chain((previous) =>
      fc.tuple(fc.constant(previous), fc.integer({ min: 0, max: previous })),
    );
    fc.assert(
      fc.property(change, fc.integer({ min: 1, max: 100 }), ([previous, delta], maxPercent) => {
        expect(isSuspiciousVariation(previous, previous + delta, maxPercent)).toBe(
          isSuspiciousVariation(previous, previous - delta, maxPercent),
        );
      }),
      RUNS,
    );
  });

  it('juste sous le seuil pas d’alerte, juste au-dessus une alerte', () => {
    fc.assert(
      fc.property(
        price,
        fc.integer({ min: 1, max: 99 }),
        fc.constantFrom(1, -1),
        (previous, maxPercent, direction) => {
          // Plus grand écart en centimes qui ne dépasse pas le seuil ; un centime de plus le dépasse.
          const largest = Number((BigInt(previous) * BigInt(maxPercent)) / 100n);
          const decide = (delta: number) =>
            isSuspiciousVariation(previous, previous + direction * delta, maxPercent);
          expect([decide(largest), decide(largest + 1)]).toEqual([false, true]);
        },
      ),
      RUNS,
    );
  });
});

describe('COL-33 : propriétés du prix anormal', () => {
  const price = fc.integer({ min: 1, max: MAX_PRICE_CENTS });

  it('sans médiane représentative, aucun prix n’est anormal', () => {
    fc.assert(
      fc.property(price, (cents) => {
        expect(isAbnormalPrice(cents, null)).toBe(false);
      }),
      RUNS,
    );
  });

  it('le prix médian n’est jamais anormal', () => {
    fc.assert(
      fc.property(price, (cents) => {
        expect(isAbnormalPrice(cents, cents)).toBe(false);
      }),
      RUNS,
    );
  });
});
