import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { PairingProvider } from './components/AccountControls';
import { AppProvider } from './context/AppContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthSplash, AuthUnavailable, SetupPage, VerifyPage } from './pages/AuthPage';
import './styles/base.css';
import './styles/library.css';
import './styles/pages.css';
import './styles/reader.css';
import './styles/theme.css';
import './styles/auth.css';

/**
 * Access verification sits outside the reader providers: books, reading
 * progress and SSE are only loaded after the passphrase / QR check succeeds.
 */
function Root() {
  const { status, loading, error } = useAuth();
  if (loading) return <AuthSplash />;
  if (error || !status) return <AuthUnavailable />;
  if (!status.authEnabled) {
    return (
      <PairingProvider>
        <AppProvider>
          <App />
        </AppProvider>
      </PairingProvider>
    );
  }
  if (!status.configured) return <SetupPage />;
  if (!status.authenticated) return <VerifyPage />;
  return (
    <PairingProvider>
      <AppProvider>
        <App />
      </AppProvider>
    </PairingProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Root />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);

if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // The app works normally even when service workers are unavailable.
      });
    });
  } else {
    void navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) void registration.unregister();
    });
  }
}
