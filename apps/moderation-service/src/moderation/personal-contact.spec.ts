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
  ])('laisse passer : %s', (text) => {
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
