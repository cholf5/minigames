import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { applyInitialTheme } from './app/theme';
import { registerServiceWorker } from './pwa/register';
import './styles/index.css';

applyInitialTheme();

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element #root was not found');

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Production-only, non-blocking; safely no-ops in dev and unsupported environments.
void registerServiceWorker();
