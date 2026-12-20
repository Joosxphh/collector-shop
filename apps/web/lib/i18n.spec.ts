// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { format, formatDate, formatPrice, plural, translator } from './i18n';

describe('textes', () => {
  it('remplace les variables et laisse visibles celles qui manquent', () => {
    expect(format('Page {page} sur {total}', { page: 2 })).toBe('Page 2 sur {total}');
  });

  it('accorde au singulier et au pluriel (0 et 1 au singulier en français)', () => {
    const t = translator('catalog');
    expect(plural(t, 'results', 0)).toBe('0 article');
    expect(plural(t, 'results', 1)).toBe('1 article');
    expect(plural(t, 'results', 3)).toBe('3 articles');
  });

  it('renvoie la clé d’un texte absent, pour qu’il soit repéré', () => {
    const t = translator('common') as (key: string) => string;
    expect(t('inconnu')).toBe('inconnu');
  });

  it('n’a que des textes non vides', () => {
    const dir = path.resolve(__dirname, '../messages/fr');
    for (const file of readdirSync(dir)) {
      const messages = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as Record<
        string,
        string
      >;
      for (const [key, value] of Object.entries(messages)) {
        expect(value.trim(), `${file} : ${key}`).not.toBe('');
      }
    }
  });
});

describe('formats français', () => {
  it('affiche les prix en euros, sans centimes s’ils sont nuls', () => {
    expect(formatPrice(12_000).replace(/\s/g, ' ')).toBe('120 €');
    expect(formatPrice(9_550).replace(/\s/g, ' ')).toBe('95,50 €');
  });

  it('affiche les dates en toutes lettres', () => {
    expect(formatDate('2026-12-20T10:30:00Z')).toMatch(/20 décembre 2026/);
  });
});
