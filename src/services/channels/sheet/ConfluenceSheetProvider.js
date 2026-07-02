import api, { route } from '@forge/api';
import { SheetProvider } from './SheetProvider.js';

const MAX_ATTEMPTS = 4;
const RETRY_DELAYS_MS = [300, 600, 900];
const CONCURRENCY_ERROR = 'Could not append row after concurrent edits, please retry.';

// Column order must match the tracker table exactly.
const SHEET_COLUMNS = [
  'sNo', 'group', 'knownIssuePrevSG', 'releaseVersion', 'applicationOwner',
  'qaLead', 'assignedTo', 'status', 'application', 'jiraIssue', 'issueType',
  'jiraNumber', 'startDay', 'tcsBlocked', 'issueDescription', 'emailSubject',
  'appSystem', 'environment', 'vsReviewer', 'endDay', 'impactReleaseSignoff',
  'blockingReleaseSignoff', 'comments',
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildRowHtml(record) {
  const cells = SHEET_COLUMNS
    .map((key) => `<td><p>${escapeHtml(record[key])}</p></td>`)
    .join('');
  return `<tr>${cells}</tr>`;
}

// Locates the first <table>'s <tbody> in the storage HTML and returns where to
// splice in a new row plus how many data rows already exist (header excluded).
function findTbodyInsertionPoint(html) {
  const tableOpenMatch = /<table[^>]*>/i.exec(html);
  if (!tableOpenMatch) return null;

  const tableStart = tableOpenMatch.index;
  const tableCloseIdx = html.indexOf('</table>', tableStart);
  if (tableCloseIdx === -1) return null;

  const tableInner = html.slice(tableStart, tableCloseIdx);
  const tbodyOpenMatch = /<tbody[^>]*>/i.exec(tableInner);
  if (!tbodyOpenMatch) return null;

  const tbodyOpenEnd = tableStart + tbodyOpenMatch.index + tbodyOpenMatch[0].length;
  const tbodyCloseRelIdx = html.slice(tbodyOpenEnd).search(/<\/tbody>/i);
  if (tbodyCloseRelIdx === -1) return null;
  const tbodyCloseIdx = tbodyOpenEnd + tbodyCloseRelIdx;

  const tbodyContent = html.slice(tbodyOpenEnd, tbodyCloseIdx);
  const rowMatches = tbodyContent.match(/<tr[\s\S]*?<\/tr>/gi) || [];

  let dataRowCount = rowMatches.length;
  if (rowMatches.length > 0 && /<th[\s>]/i.test(rowMatches[0])) {
    dataRowCount = rowMatches.length - 1;
  }

  return { insertIndex: tbodyCloseIdx, dataRowCount };
}

class ConfluenceSheetProvider extends SheetProvider {
  constructor() {
    super('ConfluenceSheet');
  }

  async appendRow(record) {
    const pageId = process.env.SHEET_PAGE_ID;
    if (!pageId) {
      return { ok: false, error: 'SHEET_PAGE_ID not set.' };
    }

    let lastError = CONCURRENCY_ERROR;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const getRes = await api.asApp().requestConfluence(
          route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
          { method: 'GET' }
        );

        if (getRes.status !== 200) {
          const body = await getRes.text();
          console.error('ConfluenceSheetProvider: failed to read page', getRes.status, body.slice(0, 300));
          return { ok: false, error: 'Could not read the tracker page.' };
        }

        const page = await getRes.json();
        const currentHtml = page?.body?.storage?.value || '';
        const currentVersion = page?.version?.number;
        const title = page?.title;

        const insertion = findTbodyInsertionPoint(currentHtml);
        if (!insertion) {
          return { ok: false, error: 'Tracker table not found on the page.' };
        }

        record.sNo = insertion.dataRowCount + 1;
        const rowHtml = buildRowHtml(record);
        const updatedHtml = currentHtml.slice(0, insertion.insertIndex)
          + rowHtml
          + currentHtml.slice(insertion.insertIndex);

        const putRes = await api.asApp().requestConfluence(
          route`/wiki/api/v2/pages/${pageId}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: pageId,
              status: 'current',
              title,
              body: { representation: 'storage', value: updatedHtml },
              version: { number: currentVersion + 1, message: 'Incident row appended by QA Agent' },
            }),
          }
        );

        if (putRes.status === 200 || putRes.status === 201) {
          return { ok: true, providerResult: { appended: true, sNo: record.sNo } };
        }

        const putBody = await putRes.text();
        const isVersionConflict = putRes.status === 409 || /version/i.test(putBody);

        if (!isVersionConflict) {
          console.error('ConfluenceSheetProvider: failed to write page', putRes.status, putBody.slice(0, 300));
          return { ok: false, error: 'Could not update the tracker page.' };
        }

        console.warn('ConfluenceSheetProvider: version conflict, retrying', { attempt });
        lastError = CONCURRENCY_ERROR;
      } catch (err) {
        console.error('ConfluenceSheetProvider.appendRow error', err?.message || err);
        lastError = CONCURRENCY_ERROR;
      }

      if (attempt < MAX_ATTEMPTS) {
        await sleep(RETRY_DELAYS_MS[attempt - 1]);
      }
    }

    return { ok: false, error: lastError };
  }
}

export { ConfluenceSheetProvider };
