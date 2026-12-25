import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, type Brand } from './api';
import App from './App';
import { setBrand } from './brand';
import './styles.css';
import { applyTheme } from './theme';

applyTheme();

// A marca vem antes da primeira tela para o nome do app não trocar na frente da pessoa.
void api
  .get<Brand>('/api/brand')
  .then(setBrand)
  .catch(() => undefined)
  .then(() => {
    applyTheme();
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
