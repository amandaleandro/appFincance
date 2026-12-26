import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, type Brand } from './api';
import App from './App';
import { setBrand } from './brand';
import './styles.css';
import { applyTheme } from './theme';

applyTheme();

// A marca vem antes da primeira tela para o nome do app não trocar na frente da pessoa.
// Se o servidor demorar, o app abre mesmo assim.
const brand = api.get<Brand>('/api/brand').then(setBrand).catch(() => undefined);
void Promise.race([brand, new Promise((done) => setTimeout(done, 3000))]).then(() => {
  applyTheme();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
