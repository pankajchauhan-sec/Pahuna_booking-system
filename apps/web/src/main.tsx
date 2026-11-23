import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { ApiError } from './api';
import { App } from './App';
import './i18n';
import './styles.css';
import { registerServiceWorker } from './pwa';
import { applyTheme } from './theme';

applyTheme();
registerServiceWorker(); // installable app on staff phones (S17); https or localhost only, silent otherwise
const queries: QueryClient = new QueryClient({
  // A session that ends (signed out elsewhere, removed by the owner, expired) sends everyone back to sign-in.
  queryCache: new QueryCache({ onError: e => { if (e instanceof ApiError && e.status === 401) queries.setQueryData(['me'], null); } }),
  defaultOptions: {
    // Signed out, no property, or a rule said no: retrying won't help. Network blips: try twice.
    queries: { retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2, refetchOnWindowFocus: true, staleTime: 15_000 },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <BrowserRouter><App /></BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
