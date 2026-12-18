import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LicenseGate } from './components/License';
import { keepLibrary } from './library';
import './styles.css';

keepLibrary();
createRoot(document.getElementById('root')!).render(
  <LicenseGate>
    <App />
  </LicenseGate>,
);
