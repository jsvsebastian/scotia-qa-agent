import api, { route } from '@forge/api';

const cacheStore = new Map();
const CACHE_TTL = 60_000;

function stripTags(html) {
  return html.replace(/<[^>]*>/g, '').trim();
}

function stripTagsWithSpacing(html) {
  return html
    .replace(/<\/(?:p|div|li)>|<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidEmail(token) {
  const atCount = (token.match(/@/g) || []).length;
  if (atCount !== 1) return false;
  const afterAt = token.slice(token.indexOf('@') + 1);
  return afterAt.includes('.');
}

function parseStorageTable(html, teamCol, emailCol) {
  const map = new Map();
  const tableMatch = html.match(/<table[^>]*>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return map;

  const rows = tableMatch[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  if (!rows || rows.length < 2) return map;

  const headerCells = rows[0].match(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi) || [];
  const headers = headerCells.map((c) => stripTags(c).toLowerCase());

  const teamIdx = headers.findIndex((h) => h === teamCol.toLowerCase());
  const emailIdx = headers.findIndex((h) => h === emailCol.toLowerCase());
  if (teamIdx === -1 || emailIdx === -1) return map;

  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i].match(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi) || [];
    if (cells.length <= Math.max(teamIdx, emailIdx)) continue;

    const teamKey = stripTags(cells[teamIdx]).trim();
    if (!teamKey) continue;

    const rawEmail = stripTagsWithSpacing(cells[emailIdx]);
    const emails = rawEmail
      .split(/\s+/)
      .map((e) => e.trim())
      .filter((e) => {
        if (!e) return false;
        if (!e.includes('@')) return false;
        if (!isValidEmail(e)) {
          console.warn(`[notificationDirectory] rejected malformed email token "${e}" for team "${teamKey}"`);
          return false;
        }
        return true;
      });

    if (emails.length > 0) {
      map.set(teamKey, emails);
    }
  }

  return map;
}

async function loadDirectory() {
  const pageId = process.env.NOTIFICATION_DIRECTORY_PAGE_ID;
  if (!pageId) {
    console.error('NOTIFICATION_DIRECTORY_PAGE_ID not set');
    return new Map();
  }

  const now = Date.now();
  const cached = cacheStore.get(pageId);
  if (cached && now - cached.ts < CACHE_TTL) return cached.data;

  const teamCol = process.env.NOTIFICATION_DIRECTORY_TEAM_COLUMN || 'Equipos';
  const emailCol = process.env.NOTIFICATION_DIRECTORY_EMAIL_COLUMN || 'Correo';

  try {
    const res = await api.asApp().requestConfluence(
      route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
      { method: 'GET' }
    );

    if (res.status !== 200) {
      const body = await res.text();
      console.error('Failed to read directory page', res.status, body.slice(0, 300));
      return new Map();
    }

    const data = await res.json();
    const html = data?.body?.storage?.value || '';
    const result = parseStorageTable(html, teamCol, emailCol);
    cacheStore.set(pageId, { data: result, ts: now });
    return result;
  } catch (err) {
    console.error('notificationDirectory error', err.message || err);
    return new Map();
  }
}

export { loadDirectory };
