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

function parseStorageTable(html, accountIdCol, nameCol, roleCol, phoneCol, emailCol, qaLeadCol) {
  const map = new Map();
  const tableMatch = html.match(/<table[^>]*>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return map;

  const rows = tableMatch[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  if (!rows || rows.length < 2) return map;

  const headerCells = rows[0].match(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi) || [];
  const headers = headerCells.map((c) => stripTags(c).toLowerCase());

  const accountIdIdx = headers.findIndex((h) => h === accountIdCol.toLowerCase());
  const nameIdx = headers.findIndex((h) => h === nameCol.toLowerCase());
  const roleIdx = headers.findIndex((h) => h === roleCol.toLowerCase());
  const phoneIdx = headers.findIndex((h) => h === phoneCol.toLowerCase());
  const emailIdx = headers.findIndex((h) => h === emailCol.toLowerCase());
  const qaLeadIdx = headers.findIndex((h) => h === qaLeadCol.toLowerCase());
  if (accountIdIdx === -1) return map;

  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i].match(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi) || [];
    const maxIdx = Math.max(accountIdIdx, nameIdx, roleIdx, phoneIdx, emailIdx, qaLeadIdx);
    if (cells.length <= maxIdx) continue;

    const accountId = stripTagsWithSpacing(cells[accountIdIdx]);
    if (!accountId) continue;

    const fullName = nameIdx !== -1 ? stripTagsWithSpacing(cells[nameIdx]) : '';
    const role = roleIdx !== -1 ? stripTagsWithSpacing(cells[roleIdx]) : '';
    const phone = phoneIdx !== -1 ? stripTagsWithSpacing(cells[phoneIdx]) : '';
    const email = emailIdx !== -1 ? stripTagsWithSpacing(cells[emailIdx]) : '';
    const qaLead = qaLeadIdx !== -1 ? stripTagsWithSpacing(cells[qaLeadIdx]) : '';

    map.set(accountId, { fullName, role, phone, email, qaLead });
  }

  return map;
}

async function loadSignatures() {
  const pageId = process.env.USER_SIGNATURES_PAGE_ID;
  if (!pageId) {
    console.error('USER_SIGNATURES_PAGE_ID not set');
    return new Map();
  }

  const now = Date.now();
  const cached = cacheStore.get(pageId);
  if (cached && now - cached.ts < CACHE_TTL) return cached.data;

  const accountIdCol = process.env.USER_SIGNATURES_ACCOUNTID_COLUMN || 'Atlassian Account ID';
  const nameCol = process.env.USER_SIGNATURES_NAME_COLUMN || 'Name';
  const roleCol = process.env.USER_SIGNATURES_ROLE_COLUMN || 'Role';
  const phoneCol = process.env.USER_SIGNATURES_PHONE_COLUMN || 'Phone';
  const emailCol = process.env.USER_SIGNATURES_EMAIL_COLUMN || 'Email';
  const qaLeadCol = process.env.USER_SIGNATURES_QALEAD_COLUMN || 'Qa Lead';

  try {
    const res = await api.asApp().requestConfluence(
      route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
      { method: 'GET' }
    );

    if (res.status !== 200) {
      const body = await res.text();
      console.error('Failed to read signatures page', res.status, body.slice(0, 300));
      return new Map();
    }

    const data = await res.json();
    const html = data?.body?.storage?.value || '';
    const result = parseStorageTable(html, accountIdCol, nameCol, roleCol, phoneCol, emailCol, qaLeadCol);
    cacheStore.set(pageId, { data: result, ts: now });
    return result;
  } catch (err) {
    console.error('userSignatures error', err.message || err);
    return new Map();
  }
}

export { loadSignatures };
