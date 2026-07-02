import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import api, { route } from '@forge/api';
import { STATES, CODES, ok, fail } from './services/IncidentDTO.js';
import { AIProvider } from './services/ai/AIProvider.js';
import { cacheKey, readCache } from './services/storage/cache.js';
import { isAllowed } from './services/storage/rateLimiter.js';
import { createJob, getJob } from './services/storage/jobStore.js';
import { JiraChannel } from './services/channels/JiraChannel.js';
import { EmailChannel, composeIncidentEmail } from './services/channels/EmailChannel.js';
import { loadSignatures } from './services/directory/userSignatures.js';
import { composeSheetRecord } from './services/channels/sheet/composeSheetRecord.js';
import { SheetProviderFactory } from './services/channels/sheet/SheetProviderFactory.js';

const resolver = new Resolver();
const queue = new Queue({ key: 'incident-queue' });

function generateJobId() {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `job-${ts}-${rand}`;
}

resolver.define('estructurarIncidente', async (req) => {
  const { payload, context } = req;

  const narrative = AIProvider.sanitize(payload?.narrative);
  if (!narrative) {
    return fail(CODES.VALIDATION, 'A narrative description is required.');
  }

  const rateCheck = await isAllowed(context?.accountId);
  if (!rateCheck.ok) {
    return fail(CODES.RATE_LIMIT, 'Rate limit reached. Please try again in 1 minute.');
  }

  const key = cacheKey(payload);
  const cached = await readCache(key);
  if (cached) {
    return ok(STATES.DONE, { data: cached, jobId: null, cache: true });
  }

  const jobId = generateJobId();
  await createJob(jobId);
  await queue.push({ body: { jobId, cacheKey: key, payload } });

  return ok(STATES.PENDING, { jobId, data: null });
});

resolver.define('consultarEstado', async (req) => {
  const { payload } = req;
  const jobId = payload?.jobId;

  if (!jobId) {
    return fail(CODES.VALIDATION, 'A jobId is required.');
  }

  const job = await getJob(jobId);
  if (!job) {
    return fail(CODES.NOT_FOUND, 'Job not found or has expired.');
  }

  if (job.state === STATES.ERROR) {
    return fail(job.error?.code || CODES.AI_ERROR, job.error?.message || 'An unexpected error occurred.');
  }

  return ok(job.state, { data: job.data, jobId });
});

const JIRA_PROJECTS = ['ETELLER', 'IAP', 'CMS'];

resolver.define('jiraDiagnostics', async () => {
  const results = {};

  let projectSearchOk = false;
  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/project/search`, { method: 'GET' });
    projectSearchOk = res.status === 200;
  } catch {
    projectSearchOk = false;
  }

  for (const key of JIRA_PROJECTS) {
    try {
      const res = await api.asApp().requestJira(
        route`/rest/api/3/issue/createmeta?projectKeys=${key}&expand=projects.issuetypes`,
        { method: 'GET' }
      );

      if (res.status !== 200) {
        const body = await res.text();
        results[key] = { accessible: false, error: `HTTP ${res.status}: ${body.slice(0, 200)}` };
        continue;
      }

      const data = await res.json();
      const project = data.projects?.find((p) => p.key === key);

      if (!project) {
        results[key] = { accessible: false, error: 'Project not found in createmeta response' };
        continue;
      }

      const issueTypes = (project.issuetypes || []).map((t) => ({ id: t.id, name: t.name }));
      results[key] = { accessible: true, issueTypes };
    } catch (err) {
      results[key] = { accessible: false, error: err.message || 'Unknown error' };
    }
  }

  let userSearch = {};
  try {
    const usRes = await api.asApp().requestJira(
      route`/rest/api/3/user/search?query=a`,
      { method: 'GET' }
    );
    if (usRes.status !== 200) {
      userSearch = { error: `HTTP ${usRes.status}` };
    } else {
      const usData = await usRes.json();
      const sample = (usData || []).slice(0, 10);
      userSearch = {
        sampleSize: sample.length,
        users: sample.map((u) => ({
          displayName: u.displayName || null,
          accountId: u.accountId || null,
          emailAddress: u.emailAddress || null,
        })),
      };
    }
  } catch {
    userSearch = { error: 'User search request failed' };
  }

  return { ok: true, projectSearchOk, projects: results, userSearch };
});

resolver.define('createJiraTicket', async (req) => {
  const channel = new JiraChannel();
  const result = await channel.deliver(req.payload || {});
  if (result.ok) {
    return { ...result, issueKey: result.key };
  }
  return result;
});

resolver.define('sendIncidentEmail', async (req) => {
  const { payload, context } = req;
  try {
    const channel = new EmailChannel();
    const result = await channel.deliver({ ...(payload || {}), accountId: context?.accountId });

    if (result?.ok) {
      const recipients = result.recipients || [];
      console.log('SEND_EMAIL_RESOLVER_RETURN', { ok: true, recipientsCount: recipients.length });
      return { ok: true, recipients };
    }

    console.log('SEND_EMAIL_RESOLVER_RETURN', { ok: false, recipientsCount: 0 });
    return { ok: false, error: result?.error || 'Failed to send email.' };
  } catch (err) {
    console.error('sendIncidentEmail resolver error', err);
    console.log('SEND_EMAIL_RESOLVER_RETURN', { ok: false, recipientsCount: 0 });
    return { ok: false, error: 'An unexpected error occurred while sending email.' };
  }
});

resolver.define('previewIncidentEmail', async (req) => {
  const { payload, context } = req;
  try {
    const composed = await composeIncidentEmail({ ...(payload || {}), accountId: context?.accountId });

    if (!composed.ok) {
      return { ok: false, error: composed.error || 'Unable to generate email preview.' };
    }

    return {
      ok: true,
      subject: composed.subject,
      recipients: composed.recipients,
      html: composed.html,
      replyTo: composed.replyTo || null,
      signaturePresent: composed.signaturePresent,
    };
  } catch (err) {
    console.error('previewIncidentEmail resolver error', err);
    return { ok: false, error: 'An unexpected error occurred while generating the email preview.' };
  }
});

resolver.define('searchAssignableUsers', async (req) => {
  const { payload } = req;
  const query = payload?.query || '';
  const jiraProject = payload?.jiraProject;

  try {
    const res = await api
      .asApp()
      .requestJira(
        route`/rest/api/3/user/assignable/search?project=${jiraProject}&maxResults=50`,
        { method: 'GET' }
      );

    if (res.status !== 200) {
      const body = await res.text();
      console.error('searchAssignableUsers non-200 response', res.status, body.slice(0, 200));
      return { ok: false, error: 'Unable to search users at this time.' };
    }

    const data = await res.json();
    const realUsers = (data || []).filter((u) => u.accountType === 'atlassian');

    const trimmedQuery = query.trim().toLowerCase();
    const matched = trimmedQuery
      ? realUsers.filter((u) => (u.displayName || '').toLowerCase().includes(trimmedQuery))
      : realUsers;

    const users = matched.map((u) => ({
      displayName: u.displayName || null,
      accountId: u.accountId || null,
      email: u.emailAddress || null,
    }));

    return { ok: true, users };
  } catch (err) {
    console.error('searchAssignableUsers resolver error', err);
    return { ok: false, error: 'An unexpected error occurred while searching users.' };
  }
});

resolver.define('appendIncidentToSheet', async (req) => {
  const { payload, context } = req;

  try {
    const {
      incident, jiraIssueKey, applicationLabel, releaseLabel, environmentLabel,
      supportTeam, assigneeDisplayName, knownIssue, tcsBlocked, impactSignoff,
      blockingSignoff, emailSubject,
    } = payload || {};

    if (!incident || !jiraIssueKey) {
      return { ok: false, error: 'Missing incident data or Jira issue key.' };
    }

    if (!process.env.SHEET_PAGE_ID) {
      console.error('SHEET_PAGE_ID not set');
    }

    const signatures = await loadSignatures();
    const signature = signatures.get(context?.accountId) || null;

    const record = composeSheetRecord({
      incident,
      jiraIssueKey,
      applicationLabel,
      releaseLabel,
      environmentLabel,
      supportTeam,
      assigneeDisplayName,
      knownIssue,
      tcsBlocked,
      impactSignoff,
      blockingSignoff,
      emailSubject,
      applicationOwner: signature?.fullName || '',
      qaLead: signature?.qaLead || '',
      existingRowCount: 0,
    });

    const provider = SheetProviderFactory.get();
    const result = await provider.appendRow(record);

    if (!result || !result.ok) {
      return { ok: false, error: result?.error || 'Sheet provider failed to append row.' };
    }

    return { ok: true };
  } catch (err) {
    console.error('appendIncidentToSheet resolver error', err);
    return { ok: false, error: 'An unexpected error occurred while adding to the sheet.' };
  }
});

export const handler = resolver.getDefinitions();
