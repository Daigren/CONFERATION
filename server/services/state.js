import { ROLE } from '../constants.js';
import { listApplications, listComments } from './applications.js';
import { toUserDto } from './auth.js';
import { listConferences } from './conferences.js';

export function buildStateForUser(db, user) {
  if (!user) {
    return {
      user: null,
      users: [],
      conferences: [],
      applications: [],
      comments: [],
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
    };
  }

  const applications = listApplications(db, { userId: user.id });
  const comments = listComments(db, { userId: user.id });
  const conferences = listConferences(db, {
    activeOnly: true,
    includeIds: applications.map((a) => a.conferenceId),
  });

  return {
    user,
    users: [user],
    conferences,
    applications,
    comments,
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
