import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateArticleDto } from './create-article.dto';

const valid = {
  shopId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  categoryId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d',
  title: 'Poster dédicacé',
  description: 'Affiche originale signée',
  priceCents: 12000,
  shippingCents: 800,
  photoUrls: ['https://images.collector.test/1.jpg'],
};

const invalidProperties = (body: object) =>
  validateSync(plainToInstance(CreateArticleDto, body)).map((error) => error.property);

describe('CreateArticleDto', () => {
  it('accepte un article complet', () => {
    expect(invalidProperties(valid)).toEqual([]);
  });

  it.each(Object.keys(valid))('signale le champ obligatoire manquant : %s', (field) => {
    const body: Record<string, unknown> = { ...valid };
    delete body[field];
    expect(invalidProperties(body)).toEqual([field]);
  });

  it.each([
    ['sans photo (liste vide)', { photoUrls: [] }, 'photoUrls'],
    ['photo non HTTPS', { photoUrls: ['http://images.collector.test/1.jpg'] }, 'photoUrls'],
    ['photo qui n’est pas une URL', { photoUrls: ['photo.jpg'] }, 'photoUrls'],
    ['plus de 10 photos', { photoUrls: Array(11).fill(valid.photoUrls[0]) }, 'photoUrls'],
    ['prix nul', { priceCents: 0 }, 'priceCents'],
    ['prix décimal (pas en centimes)', { priceCents: 120.5 }, 'priceCents'],
    ['frais de port négatifs', { shippingCents: -1 }, 'shippingCents'],
    ['description vide', { description: '   ' }, 'description'],
    ['boutique non UUID', { shopId: 'ma-boutique' }, 'shopId'],
  ])('refuse un article %s', (_label, override, property) => {
    expect(invalidProperties({ ...valid, ...override })).toEqual([property]);
  });

  it('accepte des frais de port gratuits (0)', () => {
    expect(invalidProperties({ ...valid, shippingCents: 0 })).toEqual([]);
  });
});
