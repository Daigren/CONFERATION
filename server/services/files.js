import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../errors.js';
import { now, uid } from './auth.js';

export function sanitizeFilename(name) {
  const base = path.basename(String(name || 'file'));
  const cleaned = base.replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_').trim();
  return cleaned || 'file';
}

export function resolveSafeUploadPath(uploadsDir, relativePath) {
  const base = path.resolve(uploadsDir);
  const resolved = path.resolve(base, relativePath);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new HttpError(400, 'Некорректный путь к файлу');
  }
  return resolved;
}

export function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function moveFile(src, dst) {
  try {
    await fsp.rename(src, dst);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    await fsp.copyFile(src, dst);
    await fsp.unlink(src);
  }
}

export async function storeTempFile(tempFile, uploadsDir, applicationId, slotId, version = 1, replacedAt = null) {
  const fileId = uid();
  const relativePath = path.join(applicationId, `${fileId}.bin`);
  const targetPath = resolveSafeUploadPath(uploadsDir, relativePath);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });

  const sha256 = await computeSha256(tempFile.path);
  await moveFile(tempFile.path, targetPath);

  return {
    id: fileId,
    applicationId,
    slotId,
    originalName: sanitizeFilename(tempFile.originalname),
    storedPath: relativePath.replaceAll('\\', '/'),
    mimeType: tempFile.mimetype || 'application/octet-stream',
    size: tempFile.size,
    sha256,
    version,
    uploadedAt: now(),
    replacedAt,
  };
}

export async function storeBufferFile(buffer, originalName, mimeType, uploadsDir, applicationId, slotId, version = 1) {
  const fileId = uid();
  const relativePath = path.join(applicationId, `${fileId}.bin`);
  const targetPath = resolveSafeUploadPath(uploadsDir, relativePath);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  await fsp.writeFile(targetPath, buffer);

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    id: fileId,
    applicationId,
    slotId,
    originalName: sanitizeFilename(originalName),
    storedPath: relativePath.replaceAll('\\', '/'),
    mimeType: mimeType || 'application/octet-stream',
    size: buffer.length,
    sha256,
    version,
    uploadedAt: now(),
    replacedAt: null,
  };
}

export async function removeStoredFile(uploadsDir, storedPath) {
  if (!storedPath) return;
  const fullPath = resolveSafeUploadPath(uploadsDir, storedPath);
  await fsp.rm(fullPath, { force: true });
}

export async function cleanupTempFiles(files = []) {
  await Promise.allSettled(
    files.filter((f) => f?.path).map((f) => fsp.rm(f.path, { force: true })),
  );
}

export async function verifyStoredFile(uploadsDir, fileRecord) {
  if (!fileRecord) throw new HttpError(404, 'Файл не найден в хранилище');
  const fullPath = resolveSafeUploadPath(uploadsDir, fileRecord.stored_path);

  let stat;
  try {
    stat = await fsp.stat(fullPath);
  } catch (err) {
    if (err.code === 'ENOENT') throw new HttpError(404, 'Файл не найден в хранилище');
    throw err;
  }

  if (stat.size !== fileRecord.size) {
    throw new HttpError(500, 'Нарушена целостность файла: размер не совпадает');
  }

  const actualSha256 = await computeSha256(fullPath);
  if (actualSha256 !== fileRecord.sha256) {
    throw new HttpError(500, 'Нарушена целостность файла: контрольная сумма не совпадает');
  }

  return fullPath;
}
