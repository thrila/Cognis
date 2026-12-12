import { AuthProvider } from '@/auth/AuthProvider';
import { Footer } from '@/components/layout/Footer';
import { Header } from '@/components/layout/Header';
import { ScrollManager } from '@/components/layout/ScrollManager';
import { AppRoutes } from '@/pages/routes';

export function App() {
  return (
    <AuthProvider>
      <ScrollManager />
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" className="site-main focus:outline-none" tabIndex={-1}>
        <AppRoutes />
      </main>
      <Footer />
    </AuthProvider>
  );
}
