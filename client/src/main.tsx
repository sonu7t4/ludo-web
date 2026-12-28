import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource-variable/fredoka';
import '@fontsource-variable/nunito';
import './index.css';
import './styles/home.css';
import './styles/setup.css';
import './styles/game.css';
import './styles/modals.css';
import './styles/online.css';
import App from './App';

// Register the service worker so the app shell and offline modes work without internet.
registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
