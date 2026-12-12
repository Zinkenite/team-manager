import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { NotificationOverlay } from './components/NotificationOverlay';
import './index.css';

const isOverlayWindow =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('overlay') === '1';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isOverlayWindow ? <NotificationOverlay /> : <App />}
  </React.StrictMode>
);
