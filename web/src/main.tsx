import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, type Brand } from './api';
import App from './App';
import { setBrand } from './brand';
import './styles.css';
import { applyTheme } from './theme';

applyTheme();

const root = createRoot(document.getElementById('root')!);
let shown = false;
function show() {
  shown = true;
  applyTheme();
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

// A marca vem antes da primeira tela para o nome do app não trocar na frente da pessoa.
// Se o servidor demorar, o app abre mesmo assim e é desenhado de novo quando ela chegar.
const brand = api
  .get<Brand>('/api/brand')
  .then((b) => {
    setBrand(b);
    if (shown) show();
  })
  .catch(() => undefined);
void Promise.race([brand, new Promise((done) => setTimeout(done, 3000))]).then(() => {
  if (!shown) show();
});
