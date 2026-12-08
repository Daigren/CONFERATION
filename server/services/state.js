import { ROLE } from '../constants.js';
import { listApplications, listComments } from './applications.js';
import { toUserDto } from './auth.js';
import { listConferences } from './conferences.js';

export const DEMO_ACCOUNTS = [
  { label: 'Администратор', email: 'admin@conferation.ru', password: 'admin123' },
  { label: 'Участник', email: 'ivanov@example.com', password: 'user123' },
];

export function buildStateForUser(db, user, config) {
  const demoAccounts = config.seedDemoData ? DEMO_ACCOUNTS : [];
  if (!user) {
    return {
      user: null,
      users: [],
      conferences: [],
      applications: [],
      comments: [],
      demoAccounts,
    };
  }

  if (user.role === ROLE.ADMIN) {
    const users = db.prepare('SELECT id, fio, email, phone, organization, role, created_at FROM users ORDER BY created_at ASC').all().map(toUserDto);
    return {
      user,
      users,
      conferences: listConferences(db),
      applications: listApplications(db),
      comments: listComments(db),
      demoAccounts,
    };
  }

  const applications = listApplications(db, { userId: user.id });
  const comments = listComments(db, { userId: user.id });
  const conferences = listConferences(db, {
    activeOnly: true,
    includeIds: applications.map((a) => a.conferenceId),
  });

  const adminIds = [...new Set(comments.map((c) => c.adminId).filter(Boolean))];
  const adminUsers = adminIds.length
    ? db
        .prepare(`SELECT id, fio, role FROM users WHERE id IN (${adminIds.map(() => '?').join(',')})`)
        .all(...adminIds)
        .map((a) => ({ id: a.id, fio: a.fio, role: a.role }))
    : [];

  return {
    user,
    users: [user, ...adminUsers.filter((a) => a.id !== user.id)],
    conferences,
    applications,
    comments,
    demoAccounts,
  };
}

export function createEventHub() {
  const clients = new Set();

  const heartbeat = setInterval(() => {
    for (const res of clients) {
      if (!res.writableEnded) {
        res.write(': heartbeat\n\n');
      }
    }
  }, 25_000);
  heartbeat.unref?.();

  return {
    subscribe(res) {
      clients.add(res);
      return () => clients.delete(res);
    },
    broadcast(eventName = 'sync', payload = { ts: Date.now() }) {
      const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
      for (const res of clients) {
        if (!res.writableEnded) {
          res.write(data);
        }
      }
    },
    close() {
      clearInterval(heartbeat);
      for (const res of clients) {
        if (!res.writableEnded) res.end();
      }
      clients.clear();
    },
  };
}
