import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import {
  applyThemeColor,
  DEFAULT_THEME_COLOR,
  getStoredUserThemeColor,
} from './lib/theme';
import './styles/app.css';

// Apply theme color synchronously before initial render to prevent flash
applyThemeColor(getStoredUserThemeColor() ?? DEFAULT_THEME_COLOR);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
