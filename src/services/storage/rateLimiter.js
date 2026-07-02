import { kvs } from '@forge/kvs';

const MAX_REQUESTS = 5;

async function isAllowed(accountId) {
  if (!accountId) return { ok: true, remaining: MAX_REQUESTS };

  const window = Math.floor(Date.now() / 60000);
  const key = `rate:${accountId}:${window}`;

  const current = (await kvs.get(key)) || 0;

  if (current >= MAX_REQUESTS) {
    return { ok: false, remaining: 0 };
  }

  await kvs.set(key, current + 1);

  return { ok: true, remaining: MAX_REQUESTS - current - 1 };
}

export { isAllowed };
