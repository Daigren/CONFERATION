import { MAX_FILE_SIZE, REVIEWABLE, STATUS } from '../constants.js';
import { transaction } from '../db/database.js';
import { HttpError, ValidationError } from '../errors.js';
import { now, uid } from './auth.js';
import { getConferenceById, getFormSchema } from './conferences.js';
import { removeStoredFile, storeTempFile } from './files.js';

function hydrateApplications(db, appRows, includeReviewer = false) {
  if (!appRows.length) return [];

  const ids = appRows.map((a) => a.id);
  const placeholders = ids.map(() => '?').join(',');

  const valueRows = db
    .prepare(`SELECT * FROM application_values WHERE application_id IN (${placeholders})`)
    .all(...ids);
  const fileRows = db
    .prepare(`SELECT * FROM application_files WHERE application_id IN (${placeholders})`)
    .all(...ids);
  const historyRows = db
    .prepare(`SELECT * FROM application_status_history WHERE application_id IN (${placeholders}) ORDER BY id ASC`)
    .all(...ids);

  const valuesMap = new Map();
  for (const v of valueRows) {
    if (!valuesMap.has(v.application_id)) valuesMap.set(v.application_id, {});
    valuesMap.get(v.application_id)[v.field_id] = v.value;
  }

  const filesMap = new Map();
  for (const f of fileRows) {
    if (!filesMap.has(f.application_id)) filesMap.set(f.application_id, {});
    const meta = {
      id: f.id,
      name: f.original_name,
      size: f.size,
      type: f.mime_type,
      uploadedAt: f.uploaded_at,
      version: f.version,
    };
    if (f.replaced_at) meta.replacedAt = f.replaced_at;
    filesMap.get(f.application_id)[f.slot_id] = meta;
  }

  const historyMap = new Map();
  for (const h of historyRows) {
    if (!historyMap.has(h.application_id)) historyMap.set(h.application_id, []);
    const item = { status: h.status, at: h.at };
    if (includeReviewer && h.by_user_id) item.by = h.by_user_id;
    historyMap.get(h.application_id).push(item);
  }

  return appRows.map((a) => ({
    id: a.id,
    number: a.number,
    userId: a.user_id,
    conferenceId: a.conference_id,
    roleId: a.role_id,
    values: valuesMap.get(a.id) ?? {},
    files: filesMap.get(a.id) ?? {},
    status: a.status,
    receivedAt: a.received_at,
    statusChangedAt: a.status_changed_at,
    updatedAt: a.updated_at,
    history: historyMap.get(a.id) ?? [],
  }));
}

export function listApplications(db, { userId = null } = {}) {
  const rows = userId
    ? db.prepare('SELECT * FROM applications WHERE user_id = ? ORDER BY updated_at DESC').all(userId)
    : db.prepare('SELECT * FROM applications ORDER BY received_at DESC').all();
  return hydrateApplications(db, rows, !userId);
}

export function getApplicationById(db, id) {
  const row = db.prepare('SELECT * FROM applications WHERE id = ?').get(id);
  if (!row) return null;
  return hydrateApplications(db, [row])[0];
}

export function listComments(db, { userId = null } = {}) {
  const rows = userId
    ? db
        .prepare(
          `SELECT c.* FROM comments c
           JOIN applications a ON a.id = c.application_id
           WHERE a.user_id = ?
           ORDER BY c.created_at DESC`,
        )
        .all(userId)
    : db.prepare('SELECT * FROM comments ORDER BY created_at DESC').all();

  return rows.map((c) => ({
    id: c.id,
    applicationId: c.application_id,
    ...(!userId && { adminId: c.admin_id }),
    status: c.status,
    text: c.text,
    createdAt: c.created_at,
    read: Boolean(c.read),
  }));
}

function validateApplication(schema, values, currentFiles, newFiles) {
  const errors = {};
  for (const f of schema.fields) {
    if (f.required && !String(values?.[f.id] ?? '').trim()) {
      errors[f.id] = 'Заполните обязательное поле';
    }
  }
  for (const s of schema.fileSlots) {
    const file = newFiles[s.id];
    if (file && file.size === 0) errors[s.id] = 'Файл пуст';
    else if (file && file.size > MAX_FILE_SIZE) errors[s.id] = 'Размер файла превышает 20 МБ';
    else if (s.required && !file && !currentFiles[s.id]) errors[s.id] = 'Прикрепите обязательный документ';
  }
  return errors;
}

const pickValues = (schema, values = {}) =>
  Object.fromEntries(schema.fields.map((f) => [f.id, String(values[f.id] ?? '').trim()]));

export async function submitApplication(db, config, { userId, conferenceId, roleId, values, newFiles = {} }) {
  const conference = getConferenceById(db, conferenceId);
  if (!conference || !conference.active) {
    throw new ValidationError('Выберите активную конференцию');
  }
  if (!conference.roles.some((r) => r.id === roleId)) {
    throw new ValidationError('Выберите роль участника');
  }
  if (db.prepare('SELECT 1 FROM applications WHERE user_id = ? AND conference_id = ?').get(userId, conferenceId)) {
    throw new ValidationError('Вы уже подали заявку на эту конференцию', {}, 409);
  }

  const schema = getFormSchema(conference, roleId);
  const errors = validateApplication(schema, values, {}, newFiles);
  if (Object.keys(errors).length > 0) {
    throw new ValidationError('Заполните все обязательные поля и прикрепите документы', errors);
  }

  const applicationId = uid();
  const storedFiles = [];

  try {
    for (const s of schema.fileSlots) {
      if (newFiles[s.id]) {
        const stored = await storeTempFile(newFiles[s.id], config.uploadsDir, applicationId, s.id, 1, null);
        storedFiles.push(stored);
      }
    }

    const cleanValues = pickValues(schema, values);
    const time = now();

    transaction(db, () => {
      db.prepare("UPDATE counters SET value = value + 1 WHERE name = 'application'").run();
      const counter = db.prepare("SELECT value FROM counters WHERE name = 'application'").get();
      const number = counter.value;

      db.prepare(
        `INSERT INTO applications (id, number, user_id, conference_id, role_id, status, received_at, status_changed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(applicationId, number, userId, conferenceId, roleId, STATUS.NEW, time, time, time);

      const insertVal = db.prepare(
        'INSERT INTO application_values (application_id, field_id, value) VALUES (?, ?, ?)',
      );
      for (const [fieldId, val] of Object.entries(cleanValues)) {
        insertVal.run(applicationId, fieldId, val);
      }

      const insertFile = db.prepare(
        `INSERT INTO application_files
         (id, application_id, slot_id, original_name, stored_path, mime_type, size, sha256, version, uploaded_at, replaced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const f of storedFiles) {
        insertFile.run(
          f.id,
          f.applicationId,
          f.slotId,
          f.originalName,
          f.storedPath,
          f.mimeType,
          f.size,
          f.sha256,
          f.version,
          f.uploadedAt,
          f.replacedAt,
        );
      }

      db.prepare('INSERT INTO application_status_history (application_id, status, at, by_user_id) VALUES (?, ?, ?, NULL)').run(
        applicationId,
        STATUS.NEW,
        time,
      );
    });

    return getApplicationById(db, applicationId);
  } catch (err) {
    await Promise.allSettled(storedFiles.map((f) => removeStoredFile(config.uploadsDir, f.storedPath)));
    if (err?.message?.includes('UNIQUE constraint failed: applications.user_id, applications.conference_id')) {
      throw new ValidationError('Вы уже подали заявку на эту конференцию', {}, 409);
    }
    throw err;
  }
}

export async function resubmitApplication(db, config, { applicationId, userId, values, newFiles = {} }) {
  const app = getApplicationById(db, applicationId);
  if (!app || app.userId !== userId) {
    throw new ValidationError('Заявка не найдена', {}, 404);
  }
  if (app.status !== STATUS.REVISION) {
    throw new ValidationError('Заявка недоступна для редактирования', {}, 409);
  }

  const conference = getConferenceById(db, app.conferenceId);
  if (!conference) throw new HttpError(404, 'Конференция не найдена');

  const schema = getFormSchema(conference, app.roleId);
  const errors = validateApplication(schema, values, app.files, newFiles);
  if (Object.keys(errors).length > 0) {
    throw new ValidationError('Заполните все обязательные поля и прикрепите документы', errors);
  }

  const existingFileRows = db.prepare('SELECT * FROM application_files WHERE application_id = ?').all(applicationId);
  const existingBySlot = Object.fromEntries(existingFileRows.map((r) => [r.slot_id, r]));

  const newStoredFiles = [];
  const replacedDiskPaths = [];
  const replacedFileIds = [];

  try {
    for (const s of schema.fileSlots) {
      const uploaded = newFiles[s.id];
      if (!uploaded) continue;
      const prev = existingBySlot[s.id];
      if (prev) {
        replacedFileIds.push(prev.id);
        replacedDiskPaths.push(prev.stored_path);
      }
      const nextVersion = (prev?.version ?? 0) + 1;
      const stored = await storeTempFile(uploaded, config.uploadsDir, applicationId, s.id, nextVersion, now());
      newStoredFiles.push(stored);
    }

    const cleanValues = pickValues(schema, values);
    const time = now();

    transaction(db, () => {
      const current = db.prepare('SELECT status FROM applications WHERE id = ?').get(applicationId);
      if (!current || current.status !== STATUS.REVISION) {
        throw new ValidationError('Заявка недоступна для редактирования', {}, 409);
      }

      db.prepare('UPDATE applications SET status = ?, status_changed_at = ?, updated_at = ? WHERE id = ?').run(
        STATUS.RESUBMITTED,
        time,
        time,
        applicationId,
      );

      const upsertVal = db.prepare(
        `INSERT INTO application_values (application_id, field_id, value)
         VALUES (?, ?, ?)
         ON CONFLICT(application_id, field_id) DO UPDATE SET value = excluded.value`,
      );
      for (const [fieldId, val] of Object.entries(cleanValues)) {
        upsertVal.run(applicationId, fieldId, val);
      }

      for (const oldId of replacedFileIds) {
        db.prepare('DELETE FROM application_files WHERE id = ?').run(oldId);
      }

      const insertFile = db.prepare(
        `INSERT INTO application_files
         (id, application_id, slot_id, original_name, stored_path, mime_type, size, sha256, version, uploaded_at, replaced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const f of newStoredFiles) {
        insertFile.run(
          f.id,
          f.applicationId,
          f.slotId,
          f.originalName,
          f.storedPath,
          f.mimeType,
          f.size,
          f.sha256,
          f.version,
          f.uploadedAt,
          f.replacedAt,
        );
      }

      db.prepare('INSERT INTO application_status_history (application_id, status, at, by_user_id) VALUES (?, ?, ?, NULL)').run(
        applicationId,
        STATUS.RESUBMITTED,
        time,
      );

      db.prepare('UPDATE comments SET read = 1 WHERE application_id = ?').run(applicationId);
    });

    await Promise.allSettled(replacedDiskPaths.map((p) => removeStoredFile(config.uploadsDir, p)));
    return getApplicationById(db, applicationId);
  } catch (err) {
    await Promise.allSettled(newStoredFiles.map((f) => removeStoredFile(config.uploadsDir, f.storedPath)));
    throw err;
  }
}

export function reviewApplication(db, { applicationId, adminId, decision, text }) {
  if (decision !== STATUS.ACCEPTED && decision !== STATUS.REVISION) {
    throw new ValidationError('Некорректное решение по заявке');
  }

  const comment = String(text ?? '').trim();
  if (decision === STATUS.REVISION && !comment) {
    throw new ValidationError('Укажите комментарий с причинами возврата на доработку', {
      comment: 'Комментарий обязателен при отправке на доработку',
    });
  }

  transaction(db, () => {
    const app = db.prepare('SELECT id, status FROM applications WHERE id = ?').get(applicationId);
    if (!app) throw new ValidationError('Заявка не найдена', {}, 404);
    if (!REVIEWABLE.includes(app.status)) {
      throw new ValidationError('Решение по этой заявке уже принято', {}, 409);
    }

    const time = now();
    db.prepare('UPDATE applications SET status = ?, status_changed_at = ?, updated_at = ? WHERE id = ?').run(
      decision,
      time,
      time,
      applicationId,
    );

    db.prepare('INSERT INTO application_status_history (application_id, status, at, by_user_id) VALUES (?, ?, ?, ?)').run(
      applicationId,
      decision,
      time,
      adminId,
    );

    db.prepare(
      'INSERT INTO comments (id, application_id, admin_id, status, text, created_at, read) VALUES (?, ?, ?, ?, ?, ?, 0)',
    ).run(uid(), applicationId, adminId, decision, comment, time);
  });

  return getApplicationById(db, applicationId);
}

export function markCommentsRead(db, { userId, applicationIds = null }) {
  if (Array.isArray(applicationIds) && applicationIds.length === 0) return;

  if (Array.isArray(applicationIds)) {
    const placeholders = applicationIds.map(() => '?').join(',');
    db.prepare(
      `UPDATE comments
       SET read = 1
       WHERE read = 0
         AND application_id IN (SELECT id FROM applications WHERE user_id = ? AND id IN (${placeholders}))`,
    ).run(userId, ...applicationIds);
  } else {
    db.prepare(
      `UPDATE comments
       SET read = 1
       WHERE read = 0
         AND application_id IN (SELECT id FROM applications WHERE user_id = ?)`,
    ).run(userId);
  }
}
