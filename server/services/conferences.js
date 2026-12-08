import { FIELD_TYPES } from '../constants.js';
import { transaction } from '../db/database.js';
import { ValidationError } from '../errors.js';
import { now, uid } from './auth.js';

export function getFormSchema(conference, roleId) {
  const pick = (items) =>
    items.filter((item) => roleId in item.roles).map((item) => ({ ...item, required: item.roles[roleId] }));
  return { fields: pick(conference.fields), fileSlots: pick(conference.fileSlots) };
}

function hydrateConferences(db, confRows) {
  if (!confRows.length) return [];

  const ids = confRows.map((c) => c.id);
  const placeholders = ids.map(() => '?').join(',');

  const roleRows = db
    .prepare(`SELECT * FROM conference_roles WHERE conference_id IN (${placeholders}) ORDER BY sort_order ASC`)
    .all(...ids);
  const fieldRows = db
    .prepare(`SELECT * FROM conference_fields WHERE conference_id IN (${placeholders}) ORDER BY sort_order ASC`)
    .all(...ids);
  const slotRows = db
    .prepare(`SELECT * FROM conference_file_slots WHERE conference_id IN (${placeholders}) ORDER BY sort_order ASC`)
    .all(...ids);

  const fieldRoleRows = fieldRows.length
    ? db
        .prepare(
          `SELECT * FROM conference_field_roles WHERE field_id IN (${fieldRows.map(() => '?').join(',')})`,
        )
        .all(...fieldRows.map((f) => f.id))
    : [];

  const slotRoleRows = slotRows.length
    ? db
        .prepare(
          `SELECT * FROM conference_file_slot_roles WHERE slot_id IN (${slotRows.map(() => '?').join(',')})`,
        )
        .all(...slotRows.map((s) => s.id))
    : [];

  const fieldRolesMap = new Map();
  for (const r of fieldRoleRows) {
    if (!fieldRolesMap.has(r.field_id)) fieldRolesMap.set(r.field_id, {});
    fieldRolesMap.get(r.field_id)[r.role_id] = Boolean(r.required);
  }

  const slotRolesMap = new Map();
  for (const r of slotRoleRows) {
    if (!slotRolesMap.has(r.slot_id)) slotRolesMap.set(r.slot_id, {});
    slotRolesMap.get(r.slot_id)[r.role_id] = Boolean(r.required);
  }

  const rolesByConf = new Map();
  for (const r of roleRows) {
    if (!rolesByConf.has(r.conference_id)) rolesByConf.set(r.conference_id, []);
    rolesByConf.get(r.conference_id).push({ id: r.id, name: r.name });
  }

  const fieldsByConf = new Map();
  for (const f of fieldRows) {
    if (!fieldsByConf.has(f.conference_id)) fieldsByConf.set(f.conference_id, []);
    fieldsByConf.get(f.conference_id).push({
      id: f.id,
      label: f.label,
      type: f.type,
      options: JSON.parse(f.options_json || '[]'),
      roles: fieldRolesMap.get(f.id) ?? {},
    });
  }

  const slotsByConf = new Map();
  for (const s of slotRows) {
    if (!slotsByConf.has(s.conference_id)) slotsByConf.set(s.conference_id, []);
    slotsByConf.get(s.conference_id).push({
      id: s.id,
      label: s.label,
      hint: s.hint,
      roles: slotRolesMap.get(s.id) ?? {},
    });
  }

  return confRows.map((c) => ({
    id: c.id,
    title: c.title,
    description: c.description,
    startDate: c.start_date,
    endDate: c.end_date,
    active: Boolean(c.active),
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    roles: rolesByConf.get(c.id) ?? [],
    fields: fieldsByConf.get(c.id) ?? [],
    fileSlots: slotsByConf.get(c.id) ?? [],
  }));
}

export function listConferences(db, { activeOnly = false, includeIds = [] } = {}) {
  if (!activeOnly) {
    const rows = db.prepare('SELECT * FROM conferences ORDER BY created_at ASC').all();
    return hydrateConferences(db, rows);
  }

  const cleanIds = [...new Set(includeIds.filter(Boolean))];
  let rows;
  if (cleanIds.length > 0) {
    const placeholders = cleanIds.map(() => '?').join(',');
    rows = db
      .prepare(`SELECT * FROM conferences WHERE active = 1 OR id IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...cleanIds);
  } else {
    rows = db.prepare('SELECT * FROM conferences WHERE active = 1 ORDER BY created_at ASC').all();
  }
  return hydrateConferences(db, rows);
}

export function getConferenceById(db, id) {
  const row = db.prepare('SELECT * FROM conferences WHERE id = ?').get(id);
  if (!row) return null;
  return hydrateConferences(db, [row])[0];
}

export function validateConference(db, conf) {
  const errors = [];
  const title = String(conf?.title ?? '').trim();
  const startDate = String(conf?.startDate ?? '').trim();
  const endDate = String(conf?.endDate ?? '').trim();
  const roles = Array.isArray(conf?.roles) ? conf.roles : [];
  const fields = Array.isArray(conf?.fields) ? conf.fields : [];
  const fileSlots = Array.isArray(conf?.fileSlots) ? conf.fileSlots : [];

  if (!title) errors.push('Укажите наименование конференции');
  if (!startDate || !endDate) errors.push('Укажите сроки проведения конференции');
  else if (endDate < startDate) errors.push('Дата окончания не может быть раньше даты начала');
  if (!roles.length) errors.push('Добавьте хотя бы одну роль участника');
  if (roles.some((r) => !String(r?.name ?? '').trim())) errors.push('У каждой роли должно быть наименование');
  if ([...fields, ...fileSlots].some((i) => !String(i?.label ?? '').trim())) {
    errors.push('У каждого поля должно быть наименование');
  }
  for (const f of fields) {
    if (!Object.prototype.hasOwnProperty.call(FIELD_TYPES, f.type)) {
      errors.push(`Неизвестный тип поля «${f.label}»`);
    }
    if (f.type === 'select' && (!Array.isArray(f.options) || !f.options.length) && String(f.label ?? '').trim()) {
      errors.push(`Для поля «${f.label}» укажите варианты выбора`);
    }
  }

  if (conf?.id) {
    const roleIds = new Set(roles.map((r) => r.id));
    const usedRows = db.prepare('SELECT DISTINCT role_id FROM applications WHERE conference_id = ?').all(conf.id);
    if (usedRows.some((r) => !roleIds.has(r.role_id))) {
      errors.push('Нельзя удалить роль, по которой уже поданы заявки');
    }
  }

  return errors;
}

export function saveConference(db, confInput) {
  const errors = validateConference(db, confInput);
  if (errors.length > 0) {
    throw new ValidationError(errors[0], { list: errors });
  }

  const id = confInput.id || uid();
  const roles = confInput.roles.map((r) => ({ id: r.id || uid(), name: String(r.name).trim() }));
  const roleIds = new Set(roles.map((r) => r.id));
  const cleanRoles = (rolesMap = {}) =>
    Object.fromEntries(
      Object.entries(rolesMap)
        .filter(([roleId]) => roleIds.has(roleId))
        .map(([roleId, req]) => [roleId, Boolean(req)]),
    );

  const fields = (confInput.fields ?? []).map((f) => ({
    id: f.id || uid(),
    label: String(f.label).trim(),
    type: f.type,
    options: f.type === 'select' ? (f.options ?? []).map((o) => String(o).trim()).filter(Boolean) : [],
    roles: cleanRoles(f.roles),
  }));

  const fileSlots = (confInput.fileSlots ?? []).map((s) => ({
    id: s.id || uid(),
    label: String(s.label).trim(),
    hint: String(s.hint ?? '').trim(),
    roles: cleanRoles(s.roles),
  }));

  const timestamp = now();
  const active = confInput.active === undefined ? 1 : confInput.active ? 1 : 0;

  transaction(db, () => {
    const existing = db.prepare('SELECT id, created_at FROM conferences WHERE id = ?').get(id);
    if (!existing) {
      db.prepare(
        `INSERT INTO conferences (id, title, description, start_date, end_date, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        String(confInput.title).trim(),
        String(confInput.description ?? '').trim(),
        String(confInput.startDate).trim(),
        String(confInput.endDate).trim(),
        active,
        confInput.createdAt || timestamp,
        timestamp,
      );
    } else {
      db.prepare(
        `UPDATE conferences
         SET title = ?, description = ?, start_date = ?, end_date = ?, active = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        String(confInput.title).trim(),
        String(confInput.description ?? '').trim(),
        String(confInput.startDate).trim(),
        String(confInput.endDate).trim(),
        active,
        timestamp,
        id,
      );
    }

    // Remove only roles that were deleted (and already verified unused by applications)
    const currentRoleIds = db.prepare('SELECT id FROM conference_roles WHERE conference_id = ?').all(id).map((r) => r.id);
    for (const oldRoleId of currentRoleIds) {
      if (!roleIds.has(oldRoleId)) {
        db.prepare('DELETE FROM conference_roles WHERE id = ? AND conference_id = ?').run(oldRoleId, id);
      }
    }

    const upsertRole = db.prepare(
      `INSERT INTO conference_roles (id, conference_id, name, sort_order)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order`,
    );
    roles.forEach((r, idx) => upsertRole.run(r.id, id, r.name, idx));

    // Replace fields and file slots (applications store field_id/slot_id without cascade delete)
    db.prepare('DELETE FROM conference_fields WHERE conference_id = ?').run(id);
    db.prepare('DELETE FROM conference_file_slots WHERE conference_id = ?').run(id);

    const insertField = db.prepare(
      'INSERT INTO conference_fields (id, conference_id, label, type, options_json, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertFieldRole = db.prepare(
      'INSERT INTO conference_field_roles (field_id, role_id, required) VALUES (?, ?, ?)',
    );
    fields.forEach((f, idx) => {
      insertField.run(f.id, id, f.label, f.type, JSON.stringify(f.options), idx);
      for (const [roleId, required] of Object.entries(f.roles)) {
        insertFieldRole.run(f.id, roleId, required ? 1 : 0);
      }
    });

    const insertSlot = db.prepare(
      'INSERT INTO conference_file_slots (id, conference_id, label, hint, sort_order) VALUES (?, ?, ?, ?, ?)',
    );
    const insertSlotRole = db.prepare(
      'INSERT INTO conference_file_slot_roles (slot_id, role_id, required) VALUES (?, ?, ?)',
    );
    fileSlots.forEach((s, idx) => {
      insertSlot.run(s.id, id, s.label, s.hint, idx);
      for (const [roleId, required] of Object.entries(s.roles)) {
        insertSlotRole.run(s.id, roleId, required ? 1 : 0);
      }
    });
  });

  return getConferenceById(db, id);
}

export function setConferenceActive(db, id, active) {
  const existing = db.prepare('SELECT id FROM conferences WHERE id = ?').get(id);
  if (!existing) throw new ValidationError('Конференция не найдена', {}, 404);
  db.prepare('UPDATE conferences SET active = ?, updated_at = ? WHERE id = ?').run(active ? 1 : 0, now(), id);
  return getConferenceById(db, id);
}

export function deleteConference(db, id) {
  const existing = db.prepare('SELECT id FROM conferences WHERE id = ?').get(id);
  if (!existing) throw new ValidationError('Конференция не найдена', {}, 404);

  const used = db.prepare('SELECT 1 FROM applications WHERE conference_id = ? LIMIT 1').get(id);
  if (used) {
    throw new ValidationError('По конференции уже поданы заявки — её можно только скрыть');
  }

  db.prepare('DELETE FROM conferences WHERE id = ?').run(id);
}
