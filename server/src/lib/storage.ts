import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { forbidden } from './errors.js';

/**
 * Object storage abstraction. Local filesystem implementation; keys are always prefixed with the
 * organisation id so one tenant can never address another tenant's objects. Swap for S3-compatible
 * storage by implementing the same three functions.
 */
function resolve(orgId: string, key: string) {
  if (!/^[0-9a-f-]{36}$/.test(orgId)) throw forbidden('Invalid tenant');
  const full = path.resolve(config.storageDir, orgId, key);
  if (!full.startsWith(path.resolve(config.storageDir, orgId) + path.sep)) throw forbidden('Invalid object key');
  return full;
}

export async function putObject(orgId: string, folder: string, filename: string, data: Buffer) {
  const safe = filename.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
  const key = `${folder}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${safe}`;
  const full = resolve(orgId, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
  return { key, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') };
}

export const getObject = (orgId: string, key: string) => fs.readFile(resolve(orgId, key));
export const deleteObject = (orgId: string, key: string) => fs.rm(resolve(orgId, key), { force: true });
