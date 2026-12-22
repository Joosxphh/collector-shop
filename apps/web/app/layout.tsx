import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Header } from '@/components/Header';
import { translator } from '@/lib/i18n';
import './globals.css';

const t = translator('common');

export const metadata: Metadata = {
  title: { default: t('siteName'), template: `%s · ${t('siteName')}` },
  description: t('tagline'),
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <a href="#contenu" className="skip-link">
          {t('skipToContent')}
        </a>
        <Header />
        <main id="contenu" className="container" tabIndex={-1}>
          {children}
        </main>
        <footer className="site-footer">
          <div className="container muted">{t('tagline')}</div>
        </footer>
      </body>
    </html>
  );
}
