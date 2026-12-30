import { containsPersonalContact } from './personal-contact';

describe('US-08 : Bloquer les coordonnées personnelles (détection)', () => {
  it.each([
    'Contactez-moi : jean.dupont@gmail.com',
    'Appelez le 06 12 34 56 78',
    'Tel +33612345678 pour négocier',
  ])('US-08 Détection de coordonnées : %s', (text) => {
    expect(containsPersonalContact(text)).toBe(true);
  });

  it.each([
    'JEAN+VENTE@MAIL.EXAMPLE.CO.UK',
    '0612345678',
    '06.12.34.56.78',
    '06-12-34-56-78',
    '01/23/45/67/89',
    'fixe:0123456789.',
    '06\u00a012\u00a034\u00a056\u00a078',
    '+33 6 12 34 56 78',
    '+33 (0)6 12 34 56 78',
    '0033 6 12 34 56 78',
    // Au milieu d'une phrase
    'Tel 06/12/34/56/78 le soir',
    'Tel 0033 6 12 34 56 78 le soir',
    '+33 (0) 6 12 34 56 78',
    // Un groupe par ligne
    'Tel\n06\n12\n34\n56\n78',
    // Chiffres écrits avec des symboles
    '⓪⑥①②③④⑤⑥⑦⑧',
    '0\ufe0f\u20e36\ufe0f\u20e31\ufe0f\u20e32\ufe0f\u20e33\ufe0f\u20e34\ufe0f\u20e35\ufe0f\u20e36\ufe0f\u20e37\ufe0f\u20e38\ufe0f\u20e3',
    // Accolé à une unité, avec des espaces insécables
    'format 5 m²06\u00a012\u00a034\u00a056\u00a078',
  ])('détecte aussi : %s', (text) => {
    expect(containsPersonalContact(text)).toBe(true);
  });

  it.each([
    'Affiche de 1984, tirage 06/12, format 60 x 80 cm',
    'Achetée le 01-02-1985, 12 exemplaires connus',
    'Édition du 06/12/1984 au prix de 34 56 francs',
    'Code-barres 3760612345678901',
    'Série de 10 000 exemplaires, n° 1234567890',
    'Vendu par @collector, voir collector.shop',
    'Lot à 45 € + 33 € de port',
    'Achetée le 06/12/84, jamais exposée',
    'Prix au choix : 05€12€34€56€78€',
    'Appareil photo modèle K@2.x, boîte d’origine',
  ])('laisse passer : %s', (text) => {
    expect(containsPersonalContact(text)).toBe(false);
  });

  // Contre-exemples trouvés par les tests de propriétés (docs/tests/proprietes.md)
  it.each([
    ['séparateurs mélangés (réduit)', '010000-0000Affiche de concert'],
    ['séparateurs mélangés', 'format 60 x 80 cm09211453.03'],
    ['numéro après un exposant', 'format 5 m²07-91-61-10-29'],
    ['numéro avant un exposant', 'format 5 m0129001624²'],
    ['numéro international avant un exposant', 'format 5 m+33 2 39607507²'],
    ['email avant une lettre à accent combinant (réduit)', '1984 Aa@a.aa\u0300'],
    ['email avant un accent combinant', 'Affiche -/ds@h.gy\u0301'],
    ['numéro séparé d’un chiffre par un accent combinant', 'A0100000000\u0300\u{1d7ce}'],
  ])('COL-33 contre-exemple : %s', (_case, text) => {
    expect(containsPersonalContact(text)).toBe(true);
  });

  it.each([
    'Concert du 06/12/1984 60 x 80 cm',
    'Concert du 06.12.1984\n60 x 80 cm',
    'Concert du 06.12.1984, 60 x 80 cm',
  ])('COL-33 laisse passer une date suivie de dimensions : %j', (text) => {
    expect(containsPersonalContact(text)).toBe(false);
  });

  it('analyse sans ralentir une description de longueur maximale', () => {
    const start = performance.now();
    for (const pattern of ['a', '@a.', '0', '06 ', '+33 ']) {
      containsPersonalContact(pattern.repeat(5_000));
    }
    expect(performance.now() - start).toBeLessThan(500);
  });
});
