import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { registerServiceWorker } from './service-worker.js';
import './index.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

if (import.meta.env.PROD) {
  registerServiceWorker();
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);
