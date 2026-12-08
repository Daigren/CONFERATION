import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { initStore } from './api/db';
import './styles.css';

const rootEl = document.getElementById('root');

function renderApp() {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </React.StrictMode>,
  );
}

function renderBootstrapError(err) {
  ReactDOM.createRoot(rootEl).render(
    <div className="empty empty--page">
      <div className="empty__title">Сервер временно недоступен</div>
      <div className="empty__text">
        {err?.message || 'Не удалось подключиться к API-серверу Conferation.'}
      </div>
      <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
        Повторить попытку
      </button>
    </div>,
  );
}

initStore()
  .then(renderApp)
  .catch((err) => {
    console.error('Ошибка инициализации приложения', err);
    renderBootstrapError(err);
  });
