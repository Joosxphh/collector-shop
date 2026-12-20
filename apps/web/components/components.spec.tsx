import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ARTICLE } from '@/test/fixtures';
import { ArticleCard } from './ArticleCard';
import { FormMessages } from './FormMessages';
import { Pagination } from './Pagination';
import { Photo } from './Photo';
import { Price } from './Price';
import { reasonLabel, StatusBadge } from './StatusBadge';

const text = (element: HTMLElement) => element.textContent?.replace(/\s/g, ' ');

describe('ArticleCard', () => {
  it('montre la photo, le titre, le prix, la livraison et le badge du vendeur', () => {
    render(<ArticleCard article={ARTICLE} />);
    expect(screen.getByRole('img', { name: 'Vinyle original 1977, photo 1' })).toHaveAttribute(
      'src',
      ARTICLE.photoUrls[0],
    );
    expect(screen.getByRole('link', { name: 'Vinyle original 1977' })).toHaveAttribute(
      'href',
      `/articles/${ARTICLE.id}`,
    );
    expect(text(screen.getByText(/120/))).toBe('120 €');
    expect(text(screen.getByText(/Livraison/))).toBe('Livraison : 8 €');
    expect(screen.getByText('Vendeur particulier')).toHaveClass('badge');
    expect(screen.getByText(/Vendu par Vintage 80s/)).toBeInTheDocument();
  });
});

describe('Price', () => {
  it('annonce la livraison offerte', () => {
    render(<Price priceCents={9_550} shippingCents={0} />);
    expect(screen.getByText('Livraison offerte')).toBeInTheDocument();
  });
});

describe('Photo', () => {
  it('affiche un remplaçant si la photo ne se charge pas, ou s’il n’y en a pas', () => {
    const { rerender } = render(<Photo src="https://images.collector.test/x.jpg" alt="Poster" />);
    fireEvent.error(screen.getByRole('img', { name: 'Poster' }));
    expect(screen.getByRole('img', { name: 'Poster' })).toHaveTextContent('Pas de photo');
    rerender(<Photo alt="Sans photo" />);
    expect(screen.getByRole('img', { name: 'Sans photo' })).toHaveTextContent('Pas de photo');
  });
});

describe('Pagination', () => {
  it('garde les filtres dans les liens précédent et suivant', () => {
    render(<Pagination page={2} totalPages={3} basePath="/" params={{ categorie: 'c1' }} />);
    expect(screen.getByRole('navigation', { name: 'Pagination' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Page précédente' })).toHaveAttribute(
      'href',
      '/?categorie=c1&page=1',
    );
    expect(screen.getByRole('link', { name: 'Page suivante' })).toHaveAttribute(
      'href',
      '/?categorie=c1&page=3',
    );
    expect(screen.getByText('Page 2 sur 3')).toHaveAttribute('aria-current', 'page');
  });

  it('n’affiche rien pour une seule page, et pas de lien au-delà des bornes', () => {
    const { container, rerender } = render(<Pagination page={1} totalPages={1} basePath="/" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Pagination page={1} totalPages={2} basePath="/vendeur" />);
    expect(screen.queryByRole('link', { name: 'Page précédente' })).toBeNull();
  });
});

describe('Statut de modération', () => {
  it('affiche le statut et les motifs de rejet en toutes lettres', () => {
    render(<StatusBadge status="REJETE" />);
    expect(screen.getByText('Refusé')).toHaveClass('status-rejete');
    expect(reasonLabel('PHOTO_MANQUANTE')).toBe('Il manque une photo.');
    expect(reasonLabel('MOTIF_INCONNU')).toBe('MOTIF_INCONNU');
  });
});

describe('FormMessages', () => {
  it('annonce les erreurs comme une alerte et les confirmations comme un statut', () => {
    const { rerender, container } = render(
      <FormMessages state={{ status: 'error', messages: ['a', 'b'] }} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('ab');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    rerender(<FormMessages state={{ status: 'success', messages: ['Enregistré.'] }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Enregistré.');
    rerender(<FormMessages state={{ status: 'idle', messages: [] }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
