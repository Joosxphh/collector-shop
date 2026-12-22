import { formatPrice, translator } from '@/lib/i18n';

const t = translator('catalog');

/** Prix et frais de livraison d'un article. */
export function Price({
  priceCents,
  shippingCents,
}: {
  priceCents: number;
  shippingCents: number;
}) {
  return (
    <p className="price">
      <span className="amount">{formatPrice(priceCents)}</span>
      <span className="shipping">
        {shippingCents === 0
          ? t('freeShipping')
          : t('shippingCost', { amount: formatPrice(shippingCents) })}
      </span>
    </p>
  );
}
