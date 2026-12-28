import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { applyDisplay } from './components/AccountSettings';
import './desktop.css';
import './space.css';
import './themes.css';
import './workbench.css';

applyDisplay();
window.addEventListener('storage', ({ key }) => {
  if (!key || key === 'aura.accent' || key === 'aura.density') applyDisplay();
});

const container = document.getElementById('root');
if (!container) throw new Error('未找到 #root 挂载点');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
