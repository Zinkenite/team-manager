import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { NotificationOverlay } from './components/NotificationOverlay';
import { StillWorkingOverlay } from './components/StillWorkingOverlay';
import './index.css';

const params =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const isOverlayWindow = params?.get('overlay') === '1';
const isStillWorkingWindow = params?.get('stillworking') === '1';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isStillWorkingWindow ? (
      <StillWorkingOverlay />
    ) : isOverlayWindow ? (
      <NotificationOverlay />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
