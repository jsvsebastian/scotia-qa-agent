import { createHash } from 'crypto';
import { kvs } from '@forge/kvs';

function cacheKey(payload) {
  const raw = [
    (payload.narrative || '').toLowerCase().trim(),
    payload.application || '',
    payload.environment || '',
    payload.release || '',
  ].join('|');

  const hash = createHash('sha256').update(raw).digest('hex');
  return `cache:${hash}`;
}

async function readCache(key) {
  const entry = await kvs.get(key);
  if (!entry) return null;

  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    await kvs.delete(key);
    return null;
  }

  return entry.data;
}

async function writeCache(key, data) {
  await kvs.set(key, { data, expiresAt: Date.now() + 3600000 });
}

export { cacheKey, readCache, writeCache };
