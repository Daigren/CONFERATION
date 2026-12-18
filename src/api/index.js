// Сервисный клиентский слой: взаимодействие с серверным REST API Conferation
import { getDb, refreshState, resetClientStore } from './db';
import { ROLE } from '../constants';

export class ValidationError extends Error {
  constructor(message, fields = {}) {
    super(message);
    this.fields = fields;
  }
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
  });

  let data = null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await res.json();
  }

  if (!res.ok) {
    const message = data?.message || `Ошибка запроса (${res.status})`;
    if (data?.fields) {
      throw new ValidationError(message, data.fields);
    }
    throw new ValidationError(message);
  }

  return data;
}

function jsonOptions(method, body) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

// ---------- Пользователи ----------

export async function register(input) {
  const data = await request('/api/auth/register', jsonOptions('POST', input));
  return data.user;
}

export async function login(email, password) {
  const data = await request('/api/auth/login', jsonOptions('POST', { email, password }));
  await refreshState();
  return data.user;
}

export async function logout() {
  try {
    await request('/api/auth/logout', { method: 'POST' });
  } finally {
    resetClientStore();
    await refreshState().catch(() => {});
  }
}

export const homePathFor = (user) => (!user ? '/login' : user.role === ROLE.ADMIN ? '/admin' : '/cabinet');

// ---------- Конференции ----------

export function emptyConference() {
  return {
    id: crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`,
    title: '',
    description: '',
    startDate: '',
    endDate: '',
    active: true,
    roles: [],
    fields: [],
    fileSlots: [],
  };
}

export async function saveConference(conf) {
  const exists = getDb().conferences.some((c) => c.id === conf.id);
  const data = exists
    ? await request(`/api/conferences/${encodeURIComponent(conf.id)}`, jsonOptions('PUT', conf))
    : await request('/api/conferences', jsonOptions('POST', conf));
  await refreshState();
  return data.conference;
}

export async function setConferenceActive(id, active) {
  const data = await request(`/api/conferences/${encodeURIComponent(id)}/active`, jsonOptions('PATCH', { active }));
  await refreshState();
  return data.conference;
}

export async function deleteConference(id) {
  await request(`/api/conferences/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await refreshState();
}

// Динамическая форма: поля и файлы для комбинации «конференция + роль»
export function getFormSchema(conference, roleId) {
  const pick = (items) =>
    items.filter((item) => roleId in item.roles).map((item) => ({ ...item, required: item.roles[roleId] }));
  return { fields: pick(conference.fields), fileSlots: pick(conference.fileSlots) };
}

// ---------- Заявки ----------

function buildApplicationFormData({ conferenceId, roleId, values, newFiles }) {
  const fd = new FormData();
  if (conferenceId) fd.append('conferenceId', conferenceId);
  if (roleId) fd.append('roleId', roleId);
  fd.append('values', JSON.stringify(values ?? {}));
  for (const [slotId, file] of Object.entries(newFiles ?? {})) {
    if (file) fd.append(`file:${slotId}`, file);
  }
  return fd;
}

export async function submitApplication({ conferenceId, roleId, values, newFiles }) {
  const body = buildApplicationFormData({ conferenceId, roleId, values, newFiles });
  const data = await request('/api/applications', { method: 'POST', body });
  await refreshState();
  return data.application;
}

export async function resubmitApplication({ applicationId, values, newFiles }) {
  const body = buildApplicationFormData({ values, newFiles });
  const data = await request(`/api/applications/${encodeURIComponent(applicationId)}`, { method: 'PUT', body });
  await refreshState();
  return data.application;
}

export async function reviewApplication({ applicationId, decision, text }) {
  const data = await request(
    `/api/applications/${encodeURIComponent(applicationId)}/review`,
    jsonOptions('POST', { decision, text }),
  );
  await refreshState();
  return data.application;
}

export async function markCommentsRead(predicateOrIds) {
  const db = getDb();
  let applicationIds;
  if (typeof predicateOrIds === 'function') {
    applicationIds = [
      ...new Set(db.comments.filter((c) => !c.read && predicateOrIds(c)).map((c) => c.applicationId)),
    ];
  } else if (Array.isArray(predicateOrIds)) {
    applicationIds = predicateOrIds;
  } else {
    return;
  }

  if (applicationIds.length === 0) return;
  await request('/api/comments/read', jsonOptions('POST', { applicationIds }));
  await refreshState();
}

export function updateAdminAccount(input) {
  return request('/api/auth/account', jsonOptions('PUT', input));
}
