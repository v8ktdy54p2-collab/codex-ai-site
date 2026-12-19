import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { restoreFirebaseAuthSessionFromIndexedDb } from './utils/localPersistence.ts';
import './index.css';

async function bootstrap(): Promise<void> {
  await restoreFirebaseAuthSessionFromIndexedDb(4500);
  const { default: App } = await import('./App.tsx');
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>,
  );
}

void bootstrap();
