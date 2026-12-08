import { ROLE, STATUS } from '../constants.js';
import { transaction } from '../db/database.js';
import { createUser, uid } from './auth.js';
import { saveConference } from './conferences.js';
import { storeBufferFile } from './files.js';
import { typicalConfiguration } from './template.js';

const daysAgo = (days, hours = 0) => new Date(Date.now() - (days * 24 + hours) * 3600_000).toISOString();

export async function ensureSeed(db, config) {
  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (existingUsers > 0) return;

  if (!config.seedDemoData) {
    if (config.adminEmail && config.adminPassword) {
      await createUser(db, {
        fio: config.adminFio || 'Администратор системы',
        email: config.adminEmail,
        password: config.adminPassword,
        role: ROLE.ADMIN,
        organization: 'Организационный комитет',
      });
    }
    return;
  }

  const admin = await createUser(db, {
    fio: 'Смирнова Елена Викторовна',
    email: 'admin@conferation.ru',
    password: 'admin123',
    role: ROLE.ADMIN,
    organization: 'Организационный комитет',
  });
  const ivanov = await createUser(db, {
    fio: 'Иванов Иван Иванович',
    email: 'ivanov@example.com',
    password: 'user123',
    phone: '+7 911 600-12-34',
    organization: 'НовГУ, Политехнический институт',
  });
  const petrova = await createUser(db, {
    fio: 'Петрова Анна Сергеевна',
    email: 'petrova@example.com',
    password: 'user123',
    phone: '+7 921 700-45-67',
    organization: 'СПбГУ',
  });
  const sidorov = await createUser(db, {
    fio: 'Сидоров Пётр Алексеевич',
    email: 'sidorov@example.com',
    password: 'user123',
    phone: '+7 950 300-89-01',
    organization: 'ООО «Технопарк»',
  });

  const year = new Date().getFullYear();
  const main = saveConference(db, {
    id: uid(),
    title: 'Цифровые технологии в науке и образовании',
    description:
      'Всероссийская научно-практическая конференция. Секции: информационные системы, ' +
      'искусственный интеллект, цифровая педагогика, кибербезопасность.',
    startDate: `${year + 1}-04-14`,
    endDate: `${year + 1}-04-16`,
    active: true,
    createdAt: daysAgo(30),
    ...typicalConfiguration(),
  });

  const youth = typicalConfiguration();
  saveConference(db, {
    id: uid(),
    title: 'Молодёжь и инновации',
    description: 'Студенческая научная конференция с публикацией сборника тезисов.',
    startDate: `${year + 1}-05-20`,
    endDate: `${year + 1}-05-21`,
    active: true,
    createdAt: daysAgo(20),
    roles: [youth.roles[0], youth.roles[2]],
    fields: youth.fields.filter((f) => youth.roles[0].id in f.roles || youth.roles[2].id in f.roles),
    fileSlots: youth.fileSlots.filter((s) => youth.roles[0].id in s.roles || youth.roles[2].id in s.roles),
  });

  const [speaker, correspondent, listener] = main.roles;
  const f = main.fields.map((x) => x.id);
  const s = main.fileSlots.map((x) => x.id);

  const appSeeds = [
    {
      id: uid(),
      userId: ivanov.id,
      roleId: speaker.id,
      receivedAt: daysAgo(6, 3),
      status: STATUS.REVISION,
      values: {
        [f[0]]: 'Нейросетевые методы анализа научных текстов',
        [f[1]]: 'Искусственный интеллект',
        [f[2]]: 'В докладе рассматриваются подходы к автоматической классификации научных публикаций.',
        [f[3]]: 'Иванов И. И., Козлов Д. М. — НовГУ им. Ярослава Мудрого',
      },
      rawFiles: [
        [s[0], 'tezisy_ivanov.txt', 'Тезисы доклада (демонстрационный файл)'],
        [s[1], 'ekspertnoe_zaklyuchenie.txt', 'Экспертное заключение (демонстрационный файл)'],
        [s[2], 'prezentaciya.txt', 'Презентация (демонстрационный файл)'],
      ],
      comment:
        'Экспертное заключение не подписано руководителем. Тезисы превышают допустимый объём (2 страницы) — сократите текст.',
    },
    {
      id: uid(),
      userId: petrova.id,
      roleId: correspondent.id,
      receivedAt: daysAgo(2, 5),
      status: STATUS.NEW,
      values: {
        [f[4]]: 'Цифровые двойники образовательных программ',
        [f[5]]: 'Цифровая педагогика',
        [f[6]]: 'цифровой двойник, образовательная программа, моделирование',
        [f[7]]: 'Петрова А. С.',
      },
      rawFiles: [
        [s[3], 'statya_petrova.txt', 'Текст статьи (демонстрационный файл)'],
        [s[4], 'licenzionnyj_dogovor.txt', 'Лицензионный договор (демонстрационный файл)'],
        [s[5], 'antiplagiat.txt', 'Справка о проверке на заимствования (демонстрационный файл)'],
      ],
    },
    {
      id: uid(),
      userId: sidorov.id,
      roleId: listener.id,
      receivedAt: daysAgo(9, 1),
      status: STATUS.ACCEPTED,
      values: {
        [f[8]]: 'ООО «Технопарк»',
        [f[9]]: 'Ведущий инженер',
        [f[10]]: '+7 950 300-89-01',
        [f[11]]: 'Очно',
      },
      rawFiles: [],
      comment: '',
    },
  ];

  const preparedApps = [];
  for (const a of appSeeds) {
    const storedFiles = [];
    for (const [slotId, filename, content] of a.rawFiles) {
      const stored = await storeBufferFile(
        Buffer.from(content, 'utf8'),
        filename,
        'text/plain; charset=utf-8',
        config.uploadsDir,
        a.id,
        slotId,
        1,
      );
      storedFiles.push(stored);
    }
    preparedApps.push({ ...a, storedFiles });
  }

  transaction(db, () => {
    for (const a of preparedApps) {
      db.prepare("UPDATE counters SET value = value + 1 WHERE name = 'application'").run();
      const number = db.prepare("SELECT value FROM counters WHERE name = 'application'").get().value;
      const decidedAt = daysAgo(1, 2);
      const history = [{ status: STATUS.NEW, at: a.receivedAt, by: null }];
      if (a.status !== STATUS.NEW) history.push({ status: a.status, at: decidedAt, by: admin.id });
      const latestAt = history.at(-1).at;

      db.prepare(
        `INSERT INTO applications (id, number, user_id, conference_id, role_id, status, received_at, status_changed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(a.id, number, a.userId, main.id, a.roleId, a.status, a.receivedAt, latestAt, latestAt);

      const insertVal = db.prepare('INSERT INTO application_values (application_id, field_id, value) VALUES (?, ?, ?)');
      for (const [fieldId, val] of Object.entries(a.values)) {
        insertVal.run(a.id, fieldId, val);
      }

      const insertFile = db.prepare(
        `INSERT INTO application_files
         (id, application_id, slot_id, original_name, stored_path, mime_type, size, sha256, version, uploaded_at, replaced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      );
      for (const sf of a.storedFiles) {
        insertFile.run(
          sf.id,
          sf.applicationId,
          sf.slotId,
          sf.originalName,
          sf.storedPath,
          sf.mimeType,
          sf.size,
          sf.sha256,
          sf.version,
          sf.uploadedAt,
        );
      }

      const insertHist = db.prepare(
        'INSERT INTO application_status_history (application_id, status, at, by_user_id) VALUES (?, ?, ?, ?)',
      );
      for (const h of history) {
        insertHist.run(a.id, h.status, h.at, h.by);
      }

      if (a.comment !== undefined) {
        db.prepare(
          'INSERT INTO comments (id, application_id, admin_id, status, text, created_at, read) VALUES (?, ?, ?, ?, ?, ?, 0)',
        ).run(uid(), a.id, admin.id, a.status, a.comment, decidedAt);
      }
    }
  });
}
