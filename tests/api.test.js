import { seedFixtures } from './fixtures.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import * as serverConstants from '../server/constants.js';
import { createDatabaseBackup, initDatabase } from '../server/db/database.js';
import { ensureSeed } from '../server/services/seed.js';
import * as clientConstants from '../src/constants.js';

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  capture(res) {
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const [pair] = raw.split(';');
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const name = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      if (!val || raw.toLowerCase().includes('max-age=0')) this.cookies.delete(name);
      else this.cookies.set(name, val);
    }
  }

  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

async function apiFetch(baseUrl, jar, urlPath, options = {}) {
  const headers = new Headers(options.headers || {});
  const cookieHeader = jar?.header();
  if (cookieHeader) headers.set('cookie', cookieHeader);

  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...options,
    headers,
  });
  jar?.capture(res);
  return res;
}

async function startTestServer(overrides = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'conferation-test-'));
  const config = loadConfig({
    nodeEnv: 'test',
    dataDir: tmpRoot,
    rateLimitEnabled: false,
    ...overrides,
  });
  const db = initDatabase(config);
  if (overrides.production) await ensureSeed(db, config);
  else await seedFixtures(db, config);

  const { app, eventHub } = createApp({ db, config });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    config,
    db,
    tmpRoot,
    async close() {
      eventHub.close();
      await new Promise((resolve) => server.close(resolve));
      db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    },
  };
}

describe('Conferation server integration tests', () => {
  let ctx;

  before(async () => {
    ctx = await startTestServer();
  });

  after(async () => {
    await ctx.close();
  });

  it('keeps client and server constants synchronized', () => {
    assert.deepEqual(serverConstants.STATUS, clientConstants.STATUS);
    assert.deepEqual(serverConstants.ROLE, clientConstants.ROLE);
    assert.equal(serverConstants.MAX_FILE_SIZE, clientConstants.MAX_FILE_SIZE);
  });

  it('serves /api/health and isolates unauthenticated /api/state', async () => {
    const health = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.db, 'ok');
    assert.equal(healthJson.storage, 'ok');

    const stateRes = await fetch(`${ctx.baseUrl}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.user, null);
    assert.deepEqual(state.users, []);
    assert.deepEqual(state.applications, []);
    assert.deepEqual(state.conferences, []);
    assert.ok(!('demoAccounts' in state));

    const unauthConfs = await fetch(`${ctx.baseUrl}/api/conferences`);
    assert.equal(unauthConfs.status, 401);
  });

  it('enforces registration validation, scrypt password hashing, login, and logout', async () => {
    const badReg = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fio: 'Иванов',
        email: 'bad-email',
        phone: '12',
        password: '123',
        passwordConfirm: '456',
      }),
    });
    assert.equal(badReg.status, 400);
    const badBody = await badReg.json();
    assert.ok(badBody.fields.fio);
    assert.ok(badBody.fields.email);
    assert.ok(badBody.fields.phone);
    assert.ok(badBody.fields.password);
    assert.ok(badBody.fields.passwordConfirm);

    const reg = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fio: 'Тестов Сергей Николаевич', role: 'admin',
        email: 'testov@example.com',
        phone: '+7 999 123-45-67',
        organization: 'МГУ',
        password: 'secret123',
        passwordConfirm: 'secret123',
      }),
    });
    assert.equal(reg.status, 201);
    const regJson = await reg.json();
    assert.equal(regJson.user.email, 'testov@example.com');
    assert.equal(regJson.user.role, 'user');
    assert.equal('passwordHash' in regJson.user, false);
    assert.equal('salt' in regJson.user, false);

    const dbUser = ctx.db.prepare('SELECT salt, password_hash FROM users WHERE email = ?').get('testov@example.com');
    assert.equal(dbUser.salt.length, 32);
    assert.equal(dbUser.password_hash.length, 128);

    const jar = new CookieJar();
    const loginRes = await apiFetch(ctx.baseUrl, jar, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'testov@example.com', password: 'secret123' }),
    });
    assert.equal(loginRes.status, 200);
    assert.ok(jar.cookies.has(serverConstants.SESSION_COOKIE_NAME));

    const stateRes = await apiFetch(ctx.baseUrl, jar, '/api/state');
    const state = await stateRes.json();
    assert.equal(state.user.email, 'testov@example.com');
    assert.equal(state.applications.length, 0);
    assert.equal(state.users.length, 1);

    const logoutRes = await apiFetch(ctx.baseUrl, jar, '/api/auth/logout', { method: 'POST' });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await apiFetch(ctx.baseUrl, jar, '/api/auth/session');
    const sessionJson = await afterLogout.json();
    assert.equal(sessionJson.user, null);
  });

  it('enforces RBAC and full conference + application + file + review + resubmit lifecycle', async () => {
    const adminJar = new CookieJar();
    const userJar = new CookieJar();
    const otherUserJar = new CookieJar();

    assert.equal(
      (
        await apiFetch(ctx.baseUrl, adminJar, '/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'fixture@example.test', password: 'fixture-password' }),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await apiFetch(ctx.baseUrl, userJar, '/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'testov@example.com', password: 'secret123' }),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await apiFetch(ctx.baseUrl, otherUserJar, '/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'ivanov@example.com', password: 'user123' }),
        })
      ).status,
      200,
    );

    // Participant cannot create conference
    const forbiddenConf = await apiFetch(ctx.baseUrl, userJar, '/api/conferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'HackConf' }),
    });
    assert.equal(forbiddenConf.status, 403);

    // Admin creates conference with 1 role, 1 text field, 1 file slot
    const roleId = 'role-speaker-1';
    const fieldId = 'field-topic-1';
    const slotId = 'slot-paper-1';
    const createConfRes = await apiFetch(ctx.baseUrl, adminJar, '/api/conferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Системный анализ 2027',
        description: 'Научная конференция',
        startDate: '2027-06-10',
        endDate: '2027-06-12',
        active: true,
        roles: [{ id: roleId, name: 'Докладчик' }],
        fields: [{ id: fieldId, label: 'Тема доклада', type: 'text', options: [], roles: { [roleId]: true } }],
        fileSlots: [{ id: slotId, label: 'Статья', hint: 'PDF', roles: { [roleId]: true } }],
      }),
    });
    assert.equal(createConfRes.status, 201);
    const { conference } = await createConfRes.json();

    // Participant submits application with Cyrillic filename
    const fd = new FormData();
    fd.append('conferenceId', conference.id);
    fd.append('roleId', roleId);
    fd.append('values', JSON.stringify({ [fieldId]: 'Отказоустойчивый кластер SQLite' }));
    const fileBytesV1 = Buffer.from('Текст первой версии статьи в UTF-8', 'utf8');
    fd.append(`file:${slotId}`, new File([fileBytesV1], 'тезисы_тестов.txt', { type: 'text/plain' }));

    const submitRes = await apiFetch(ctx.baseUrl, userJar, '/api/applications', {
      method: 'POST',
      body: fd,
    });
    assert.equal(submitRes.status, 201);
    const { application: submitted } = await submitRes.json();
    assert.equal(submitted.status, 'new');
    assert.equal(submitted.files[slotId].name, 'тезисы_тестов.txt');
    assert.equal(submitted.files[slotId].version, 1);

    // Duplicate application rejected
    const dupFd = new FormData();
    dupFd.append('conferenceId', conference.id);
    dupFd.append('roleId', roleId);
    dupFd.append('values', JSON.stringify({ [fieldId]: 'Дубль' }));
    dupFd.append(`file:${slotId}`, new File([fileBytesV1], 'dup.txt', { type: 'text/plain' }));
    const dupRes = await apiFetch(ctx.baseUrl, userJar, '/api/applications', { method: 'POST', body: dupFd });
    assert.equal(dupRes.status, 409);

    // Admin cannot delete conference with submitted application, and cannot delete used role
    const delConfRes = await apiFetch(ctx.baseUrl, adminJar, `/api/conferences/${conference.id}`, {
      method: 'DELETE',
    });
    assert.equal(delConfRes.status, 400);

    // Admin edits conference metadata keeping the active role
    const updateConfRes = await apiFetch(ctx.baseUrl, adminJar, `/api/conferences/${conference.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...conference,
        description: 'Обновлённое описание',
      }),
    });
    assert.equal(updateConfRes.status, 200);

    // File RBAC: owner & admin can download; other participant gets 403
    const fileIdV1 = submitted.files[slotId].id;
    const ownerFileRes = await apiFetch(ctx.baseUrl, userJar, `/api/files/${fileIdV1}`);
    assert.equal(ownerFileRes.status, 200);
    assert.equal(await ownerFileRes.text(), 'Текст первой версии статьи в UTF-8');
    assert.match(ownerFileRes.headers.get('content-disposition'), /UTF-8''/);

    const adminFileRes = await apiFetch(ctx.baseUrl, adminJar, `/api/files/${fileIdV1}?download=1`);
    assert.equal(adminFileRes.status, 200);
    assert.match(adminFileRes.headers.get('content-disposition'), /^attachment;/);

    const otherFileRes = await apiFetch(ctx.baseUrl, otherUserJar, `/api/files/${fileIdV1}`);
    assert.equal(otherFileRes.status, 403);

    // Participant cannot review applications
    const userReviewRes = await apiFetch(ctx.baseUrl, userJar, `/api/applications/${submitted.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'accepted', text: '' }),
    });
    assert.equal(userReviewRes.status, 403);

    // Admin sends back for revision (must include comment)
    const emptyRevision = await apiFetch(ctx.baseUrl, adminJar, `/api/applications/${submitted.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'revision', text: '   ' }),
    });
    assert.equal(emptyRevision.status, 400);

    const revRes = await apiFetch(ctx.baseUrl, adminJar, `/api/applications/${submitted.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'revision', text: 'Добавьте список литературы' }),
    });
    assert.equal(revRes.status, 200);

    // Participant sees unread notification and marks read
    const userStateAfterRev = await (await apiFetch(ctx.baseUrl, userJar, '/api/state')).json();
    assert.equal(userStateAfterRev.users.length, 1);
    assert.ok(!JSON.stringify(userStateAfterRev).includes(ctx.db.prepare("SELECT id FROM users WHERE role='admin'").get().id));
    const comment = userStateAfterRev.comments.find((c) => c.applicationId === submitted.id);
    assert.equal(comment.read, false);
    assert.equal(comment.text, 'Добавьте список литературы');

    const markReadRes = await apiFetch(ctx.baseUrl, userJar, '/api/comments/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ applicationIds: [submitted.id] }),
    });
    assert.equal(markReadRes.status, 200);

    // Participant resubmits with updated file -> old disk file is cleaned up
    const oldDbFile = ctx.db.prepare('SELECT stored_path FROM application_files WHERE id = ?').get(fileIdV1);
    const oldDiskPath = path.join(ctx.config.uploadsDir, oldDbFile.stored_path);
    assert.equal(fs.existsSync(oldDiskPath), true);

    const resFd = new FormData();
    resFd.append('values', JSON.stringify({ [fieldId]: 'Отказоустойчивый кластер SQLite (испр.)' }));
    const fileBytesV2 = Buffer.from('Исправленная вторая версия статьи', 'utf8');
    resFd.append(`file:${slotId}`, new File([fileBytesV2], 'тезисы_v2.txt', { type: 'text/plain' }));

    const resubmitRes = await apiFetch(ctx.baseUrl, userJar, `/api/applications/${submitted.id}`, {
      method: 'PUT',
      body: resFd,
    });
    assert.equal(resubmitRes.status, 200);
    const { application: resubmitted } = await resubmitRes.json();
    assert.equal(resubmitted.status, 'resubmitted');
    assert.equal(resubmitted.files[slotId].version, 2);
    assert.equal(fs.existsSync(oldDiskPath), false);

    // Admin accepts application
    const acceptRes = await apiFetch(ctx.baseUrl, adminJar, `/api/applications/${submitted.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'accepted', text: 'Отличная работа!' }),
    });
    assert.equal(acceptRes.status, 200);
    const { application: accepted } = await acceptRes.json();
    assert.equal(accepted.status, 'accepted');
    assert.deepEqual(
      accepted.history.map((h) => h.status),
      ['new', 'revision', 'resubmitted', 'accepted'],
    );

    // Verify file tampering detection on disk
    const newFileId = resubmitted.files[slotId].id;
    const newDbFile = ctx.db.prepare('SELECT stored_path FROM application_files WHERE id = ?').get(newFileId);
    const newDiskPath = path.join(ctx.config.uploadsDir, newDbFile.stored_path);
    fs.writeFileSync(newDiskPath, Buffer.from('CORRUPTED_BYTES_WITH_DIFFERENT_LEN', 'utf8'));
    const tamperedRes = await apiFetch(ctx.baseUrl, userJar, `/api/files/${newFileId}`);
    assert.equal(tamperedRes.status, 500);
    const tamperedErr = await tamperedRes.json();
    assert.match(tamperedErr.message, /Нарушена целостность файла/);
  });

  it('rejects oversized uploads (>20 MB) cleanly without leaving temp files', async () => {
    const userJar = new CookieJar();
    await apiFetch(ctx.baseUrl, userJar, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sidorov@example.com', password: 'user123' }),
    });
    const state = await (await apiFetch(ctx.baseUrl, userJar, '/api/state')).json();
    const secondConf = state.conferences.find((c) => c.title.includes('Молодёжь'));
    const speakerRole = secondConf.roles[0];
    const requiredField = secondConf.fields.find((f) => speakerRole.id in f.roles);
    const requiredSlot = secondConf.fileSlots.find((s) => speakerRole.id in s.roles);

    const fd = new FormData();
    fd.append('conferenceId', secondConf.id);
    fd.append('roleId', speakerRole.id);
    fd.append('values', JSON.stringify({ [requiredField.id]: 'Тест' }));
    const tooBig = Buffer.alloc(20 * 1024 * 1024 + 1024, 65);
    fd.append(`file:${requiredSlot.id}`, new File([tooBig], 'huge.pdf', { type: 'application/pdf' }));

    const res = await apiFetch(ctx.baseUrl, userJar, '/api/applications', {
      method: 'POST',
      body: fd,
    });
    assert.equal(res.status, 413);
    const body = await res.json();
    assert.match(body.message, /20 МБ/);
    assert.equal(fs.readdirSync(ctx.config.tmpDir).length, 0);
  });

  it('creates hot SQLite backup via node:sqlite backup()', async () => {
    const backupPath = path.join(ctx.tmpRoot, 'backup-test.sqlite');
    await createDatabaseBackup(ctx.db, backupPath);
    assert.equal(fs.existsSync(backupPath), true);
    const backupDb = new DatabaseSync(backupPath);
    const count = backupDb.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
    backupDb.close();
    assert.ok(count >= 4);
  });

  it('deletes unused conference, forces attachment on HTML files, pushes SSE sync, and serves SPA fallback', async () => {
    const adminJar = new CookieJar();
    const userJar = new CookieJar();

    await apiFetch(ctx.baseUrl, adminJar, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fixture@example.test', password: 'fixture-password' }),
    });
    await apiFetch(ctx.baseUrl, userJar, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'petrova@example.com', password: 'user123' }),
    });

    // Connect SSE stream as participant
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${ctx.baseUrl}/api/events`, {
      headers: { cookie: userJar.header() },
      signal: sseAbort.signal,
    });
    assert.equal(sseRes.status, 200);
    const sseReader = sseRes.body.getReader();

    // Admin creates and deletes a temporary conference (should emit SSE sync)
    const tempRole = 'temp-role-1';
    const tempSlot = 'temp-slot-1';
    const createdRes = await apiFetch(ctx.baseUrl, adminJar, '/api/conferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Временная конференция',
        description: 'Для проверки удаления и HTML-файлов',
        startDate: '2027-07-01',
        endDate: '2027-07-02',
        active: true,
        roles: [{ id: tempRole, name: 'Докладчик' }],
        fields: [],
        fileSlots: [{ id: tempSlot, label: 'Документ', hint: '', roles: { [tempRole]: true } }],
      }),
    });
    assert.equal(createdRes.status, 201);
    const { conference: tempConf } = await createdRes.json();

    // Read SSE chunks until we observe event: sync
    let sseText = '';
    const decoder = new TextDecoder();
    while (!sseText.includes('event: sync')) {
      const { value, done } = await sseReader.read();
      if (done) break;
      sseText += decoder.decode(value, { stream: true });
    }
    assert.match(sseText, /event: sync/);
    sseAbort.abort();

    // Upload an HTML file as participant and verify server forces Content-Disposition: attachment
    const htmlFd = new FormData();
    htmlFd.append('conferenceId', tempConf.id);
    htmlFd.append('roleId', tempRole);
    htmlFd.append('values', JSON.stringify({}));
    htmlFd.append(`file:${tempSlot}`, new File(['<script>alert(1)</script>'], 'xss.html', { type: 'text/html' }));
    const htmlAppRes = await apiFetch(ctx.baseUrl, userJar, '/api/applications', { method: 'POST', body: htmlFd });
    assert.equal(htmlAppRes.status, 201);
    const { application: htmlApp } = await htmlAppRes.json();
    const htmlFileId = htmlApp.files[tempSlot].id;

    const inlineHtmlAttempt = await apiFetch(ctx.baseUrl, userJar, `/api/files/${htmlFileId}`);
    assert.equal(inlineHtmlAttempt.status, 200);
    assert.match(inlineHtmlAttempt.headers.get('content-disposition'), /^attachment;/);
    assert.equal(inlineHtmlAttempt.headers.get('x-content-type-options'), 'nosniff');

    // Create a second unused conference and delete it cleanly
    const unusedRes = await apiFetch(ctx.baseUrl, adminJar, '/api/conferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Пустая конференция',
        startDate: '2027-08-01',
        endDate: '2027-08-02',
        active: false,
        roles: [{ id: 'r-del', name: 'Участник' }],
        fields: [],
        fileSlots: [],
      }),
    });
    assert.equal(unusedRes.status, 201);
    const { conference: unusedConf } = await unusedRes.json();
    const delOk = await apiFetch(ctx.baseUrl, adminJar, `/api/conferences/${unusedConf.id}`, { method: 'DELETE' });
    assert.equal(delOk.status, 200);

    // SPA fallback on built dist/
    const spaRes = await fetch(`${ctx.baseUrl}/cabinet`);
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.headers.get('content-type'), /text\/html/);
    assert.match(await spaRes.text(), /<div id="root"><\/div>/);

    const api404 = await fetch(`${ctx.baseUrl}/api/nonexistent-endpoint`);
    assert.equal(api404.status, 404);
    assert.match(api404.headers.get('content-type'), /application\/json/);
  });

  it('supports production mode (env admin) and rate limiting', async () => {
    const prodCtx = await startTestServer({
      production: true,
      nodeEnv: "production",
      adminEmail: 'prod-admin@university.ru',
      adminPassword: 'StrongProdPassword!1',
      rateLimitEnabled: true,
    });

    try {
      const state = await (await fetch(`${prodCtx.baseUrl}/api/state`)).json();
      assert.ok(!('demoAccounts' in state));
      const { db, config } = prodCtx;
      await ensureSeed(db, { ...config, adminEmail: '', adminPassword: '' });
      assert.equal(db.prepare('SELECT count(*) n FROM users').get().n, 1);
      assert.throws(() => db.exec("INSERT INTO users SELECT 'second', fio, 'second@example.test', phone, organization, role, salt, password_hash, created_at FROM users"), /UNIQUE/);
      assert.throws(() => db.exec("DELETE FROM users"), /FOREIGN KEY/);
      assert.throws(() => db.exec("UPDATE users SET role='user'"), /demote/);

      const jar = new CookieJar();
      const loginOk = await apiFetch(prodCtx.baseUrl, jar, '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'prod-admin@university.ru', password: 'StrongProdPassword!1' }),
      });
      assert.equal(loginOk.status, 200);
      const loginJson = await loginOk.json();
      assert.equal(loginJson.user.role, 'admin');

      // Exhaust rate limit (30 requests / min)
      let hit429 = false;
      for (let i = 0; i < 35; i++) {
        const res = await fetch(`${prodCtx.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong' }),
        });
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.equal(hit429, true);
    } finally {
      await prodCtx.close();
    }
  });
});

it('refuses missing credentials, weak passwords and unmarked legacy accounts', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conf-start-'));
  const config = loadConfig({ dataDir, adminEmail: 'owner@example.test', adminPassword: '' });
  const db = initDatabase(config);
  try {
    await assert.rejects(ensureSeed(db, config), /ADMIN_PASSWORD/);
    await assert.rejects(ensureSeed(db, { ...config, adminPassword: 'weak' }), /ADMIN_PASSWORD/);
    await ensureSeed(db, { ...config, adminPassword: 'test-only-password' });
    db.exec('DELETE FROM installation');
    await assert.rejects(ensureSeed(db, config), /Legacy/);
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

it('protects account changes, keeps a single admin and invalidates all admin sessions', async () => {
  const ctx = await startTestServer();
  const a = new CookieJar(), b = new CookieJar(), user = new CookieJar();
  const send = (jar, path, body) => apiFetch(ctx.baseUrl, jar, '/api/auth/' + path, {
    method: path === 'account' ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const email = 'fixture@example.test', password = 'fixture-password';
  const next = 'new-owner@example.test', secret = 'updated-test-password';
  const change = { email: next, currentPassword: password };
  try {
    assert.equal((await send(a, 'account', change)).status, 401);
    await send(user, 'login', { email: 'ivanov@example.com', password: 'user123' });
    assert.equal((await send(user, 'account', change)).status, 403);
    for (const jar of [a, b]) assert.equal((await send(jar, 'login', { email, password })).status, 200);
    for (const invalid of [{ currentPassword: 'wrong' }, { email: 'ivanov@example.com' }, { email: 'bad' },
      { newPassword: 'short', confirmPassword: 'short' }, { newPassword: secret }]) {
      assert.equal((await send(a, 'account', { ...change, ...invalid })).status, 400);
    }
    assert.equal((await send(a, 'account', change)).status, 200);
    for (const jar of [a, b]) assert.equal((await (await apiFetch(ctx.baseUrl, jar, '/api/auth/session')).json()).user, null);
    assert.equal((await send(a, 'login', { email, password })).status, 401);
    assert.equal((await send(a, 'login', { email: next, password })).status, 200);
    assert.equal((await send(a, 'account', { ...change, newPassword: secret, confirmPassword: secret })).status, 200);
    await ensureSeed(ctx.db, { ...ctx.config, adminEmail: email, adminPassword: password });
    assert.equal((await send(a, 'login', { email: next, password })).status, 401);
    assert.equal((await send(a, 'login', { email: next, password: secret })).status, 200);
    assert.equal(ctx.db.prepare("SELECT count(*) n FROM users WHERE role='admin'").get().n, 1);
    assert.equal((await (await apiFetch(ctx.baseUrl, user, '/api/auth/session')).json()).user.role, 'user');
  } finally { await ctx.close(); }
});
