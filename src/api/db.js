// Клиентский реактивный кэш состояния, синхронизируемый с серверным API и SSE.

const emptyState = () => ({
  user: null,
  users: [],
  conferences: [],
  applications: [],
  comments: [],
  demoAccounts: [],
});

let cache = emptyState();
let initialized = false;
let inflightRefresh = null;
let eventSource = null;
const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getDb() {
  return cache;
}

export function getSessionUserId() {
  return cache.user?.id ?? null;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function disconnectEvents() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

function connectEvents() {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  if (!cache.user) {
    disconnectEvents();
    return;
  }
  if (eventSource) return;

  eventSource = new EventSource('/api/events');
  eventSource.addEventListener('sync', () => {
    refreshState().catch(() => {});
  });
  eventSource.onerror = () => {
    if (!cache.user) disconnectEvents();
  };
}

export async function refreshState() {
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    const res = await fetch('/api/state', {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error('Не удалось загрузить данные с сервера');
    }
    const next = await res.json();
    cache = {
      user: next.user ?? null,
      users: next.users ?? [],
      conferences: next.conferences ?? [],
      applications: next.applications ?? [],
      comments: next.comments ?? [],
      demoAccounts: next.demoAccounts ?? [],
    };
    initialized = true;
    emit();

    if (cache.user) connectEvents();
    else disconnectEvents();

    return cache;
  })();

  try {
    return await inflightRefresh;
  } finally {
    inflightRefresh = null;
  }
}

export async function initStore() {
  if (initialized) return cache;
  return refreshState();
}

export function resetClientStore() {
  disconnectEvents();
  cache = { ...emptyState(), demoAccounts: cache.demoAccounts };
  emit();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && initialized && cache.user) {
      refreshState().catch(() => {});
    }
  });
}

export const uid = () =>
  crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

export const now = () => new Date().toISOString();
