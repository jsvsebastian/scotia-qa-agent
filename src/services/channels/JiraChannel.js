import api, { route } from '@forge/api';
import { Channel } from './Channel.js';

const PRIORITY_MAP = { HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };

// ADF text nodes are invalid if `text` is empty/whitespace, so every value
// that can end up in one must be coerced to a non-empty fallback first.
function toSafeText(value) {
  if (value === null || value === undefined) return 'N/A';
  const str = String(value).trim();
  return str.length > 0 ? str : 'N/A';
}

function adfText(str) {
  return { type: 'text', text: toSafeText(str) };
}

function adfBoldText(str) {
  return { type: 'text', text: toSafeText(str), marks: [{ type: 'strong' }] };
}

function adfParagraph(textNodes) {
  return { type: 'paragraph', content: Array.isArray(textNodes) ? textNodes : [textNodes] };
}

// Given any raw value, returns a valid paragraph node (never empty text).
// Use this everywhere a value is inserted into the ADF.
function safeParagraph(value) {
  return adfParagraph(adfText(value));
}

function adfTableRow(headerStr, valueStr) {
  return {
    type: 'tableRow',
    content: [
      { type: 'tableHeader', content: [adfParagraph(adfBoldText(headerStr))] },
      { type: 'tableCell', content: [safeParagraph(valueStr)] },
    ],
  };
}

// An orderedList/bulletList with zero listItems is invalid ADF, so when
// there are no valid steps we fall back to a plain "N/A" paragraph instead
// of emitting an empty list.
function buildStepsSection(steps) {
  const validSteps = Array.isArray(steps)
    ? steps.filter((s) => typeof s === 'string' && s.trim().length > 0)
    : [];

  const heading = { type: 'heading', attrs: { level: 3 }, content: [adfText('Steps to reproduce')] };

  if (validSteps.length === 0) {
    return [heading, safeParagraph('N/A')];
  }

  const listItems = validSteps.map((step) => ({
    type: 'listItem',
    content: [safeParagraph(step)],
  }));

  return [heading, { type: 'orderedList', content: listItems }];
}

function buildAdf(incident, environmentLabel, requestEndpoint, responseEndpoint) {
  const rows = [
    adfTableRow('Module', incident.module),
    adfTableRow('Action', incident.action),
    adfTableRow('Scenario', incident.scenario),
    adfTableRow('Timestamp', incident.timestamp_gmt),
    adfTableRow('Environment', environmentLabel),
    adfTableRow('Endpoint / URL', requestEndpoint),
    adfTableRow('Status Code', incident.status_code),
    adfTableRow('Error Message (UI/API)', incident.error_message),
    adfTableRow('Response', responseEndpoint),
  ];

  return {
    version: 1,
    type: 'doc',
    content: [
      safeParagraph(incident.narrative_en),
      { type: 'table', attrs: { isNumberColumnEnabled: false, layout: 'default' }, content: rows },
      ...buildStepsSection(incident.steps_to_reproduce),
    ],
  };
}

class JiraChannel extends Channel {
  constructor() {
    super('Jira');
  }

  async deliver(payload) {
    const {
      jiraProject, releaseLabel, applicationLabel, environmentLabel,
      requestEndpoint, responseEndpoint, incident, assigneeAccountId,
    } = payload;

    if (!incident || !jiraProject) {
      return { ok: false, error: 'Missing incident data or project key.' };
    }

    if (!incident.timestamp_gmt) {
      incident.timestamp_gmt = new Date().toUTCString();
    }

    const summary = `${releaseLabel} - ${applicationLabel} - ${environmentLabel} - ${incident.title}`;
    const priority = incident.priority;
    const adf = buildAdf(incident, environmentLabel, requestEndpoint || 'N/A', responseEndpoint || 'N/A');

    try {
      const metaRes = await api.asApp().requestJira(
        route`/rest/api/3/issue/createmeta?projectKeys=${jiraProject}&expand=projects.issuetypes`,
        { method: 'GET' }
      );

      if (metaRes.status !== 200) {
        const body = await metaRes.text();
        console.error('createmeta failed', metaRes.status, body);
        return { ok: false, error: 'Unable to fetch project metadata' };
      }

      const metaData = await metaRes.json();
      const project = metaData.projects?.find((p) => p.key === jiraProject);
      const bugType = project?.issuetypes?.find((t) => t.name.toUpperCase() === 'BUG');

      if (!bugType) {
        return { ok: false, error: 'BUG issue type not found in project ' + jiraProject };
      }

      const mappedPriority = PRIORITY_MAP[priority];

      const fields = {
        project: { key: jiraProject },
        issuetype: { id: bugType.id },
        summary,
        description: adf,
      };
      if (mappedPriority) {
        fields.priority = { name: mappedPriority };
      }
      if (typeof assigneeAccountId === 'string' && assigneeAccountId.trim().length > 0) {
        fields.assignee = { accountId: assigneeAccountId };
      }

      // TEMP DEBUG: log the exact ADF being sent to Jira to diagnose 400s.
      console.error('ADF_DEBUG', JSON.stringify(fields.description));

      const postIssue = () => api.asApp().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields }),
      });

      let createRes = await postIssue();
      let assigneeWarning = false;

      if (createRes.status !== 201) {
        const errBody = await createRes.text();
        let errJson = null;
        try {
          errJson = JSON.parse(errBody);
        } catch {
          errJson = null;
        }

        if (fields.assignee && errJson?.errors?.assignee) {
          delete fields.assignee;
          assigneeWarning = true;
          createRes = await postIssue();
        } else if (mappedPriority && fields.priority) {
          delete fields.priority;
          createRes = await postIssue();
        } else {
          console.error('Issue creation failed', createRes.status, errBody);
          return { ok: false, error: 'Failed to create Jira issue' };
        }

        if (createRes.status !== 201) {
          const retryErrBody = await createRes.text();
          console.error('Issue creation retry failed', createRes.status, retryErrBody);
          return { ok: false, error: 'Failed to create Jira issue' };
        }
      }

      const created = await createRes.json();
      const issueKey = created.key;
      return {
        ok: true,
        key: issueKey,
        url: `https://sebastianjsvs.atlassian.net/browse/${issueKey}`,
        ...(assigneeWarning ? { assigneeWarning: true } : {}),
      };
    } catch (err) {
      console.error('JiraChannel.deliver error', err);
      return { ok: false, error: 'An unexpected error occurred while creating the ticket' };
    }
  }
}

export { JiraChannel };
