export const STATUS = {
  NEW: 'new',
  REVISION: 'revision',
  RESUBMITTED: 'resubmitted',
  ACCEPTED: 'accepted',
};

export const STATUS_ORDER = [STATUS.NEW, STATUS.REVISION, STATUS.RESUBMITTED, STATUS.ACCEPTED];

export const REVIEWABLE = [STATUS.NEW, STATUS.RESUBMITTED];

export const ROLE = { USER: 'user', ADMIN: 'admin' };

export const FIELD_TYPES = {
  text: 'Строка',
  textarea: 'Многострочный текст',
  select: 'Выбор из списка',
};

export const MAX_FILE_SIZE = 20 * 1024 * 1024;

export const SESSION_COOKIE_NAME = 'conferation_sid';

export const INLINE_SAFE_MIME = new Set([
  'application/pdf',
  'text/plain',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
