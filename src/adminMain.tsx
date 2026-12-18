// KVPhoto Admin: the app that makes activation codes, built on its own (npm run apk:admin).
// Without the private key it can do nothing but ask for it.
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { adminKey } from './admin';
import { AdminKeyForm, AdminScreen } from './components/Admin';
import './styles.css';

function AdminApp() {
  const [hasKey, setHasKey] = useState<boolean | undefined>(undefined);
  useEffect(() => void adminKey().then((k) => setHasKey(!!k)), []);
  if (hasKey === undefined) return null;
  return hasKey ? <AdminScreen onDropped={() => setHasKey(false)} /> : <AdminKeyForm onDone={() => setHasKey(true)} />;
}

createRoot(document.getElementById('root')!).render(<AdminApp />);
