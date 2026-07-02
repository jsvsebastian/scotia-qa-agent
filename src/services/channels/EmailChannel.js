import { Channel } from './Channel.js';
import { createEmailProvider } from './email/EmailProviderFactory.js';
import { loadDirectory } from '../directory/notificationDirectory.js';
import { loadSignatures } from '../directory/userSignatures.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const CELL_STYLE = 'padding:8px 12px;border:1px solid #DFE1E6;text-align:left;vertical-align:top;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#172B4D;';
const LABEL_CELL_STYLE = `${CELL_STYLE}font-weight:bold;background:#F4F5F7;width:180px;`;

function buildHtmlBody(incident, ctx) {
  const { applicationLabel, environmentLabel, jiraIssueKey, jiraIssueUrl, requestEndpoint, timestamp, signature } = ctx;

  const issueIdValue = jiraIssueKey
    ? `<a href="${escapeHtml(jiraIssueUrl || '#')}" target="_blank">${escapeHtml(jiraIssueKey)}</a>`
    : 'N/A';

  const stepsValue = (incident.steps_to_reproduce || []).length
    ? `<ol style="margin:0;padding-left:18px;">${(incident.steps_to_reproduce || [])
        .map((s) => `<li>${escapeHtml(s)}</li>`)
        .join('')}</ol>`
    : 'N/A';

  const row = (label, valueHtml) =>
    `<tr><td style="${LABEL_CELL_STYLE}">${escapeHtml(label)}</td><td style="${CELL_STYLE}">${valueHtml}</td></tr>`;

  const rows = [
    row('Issue ID', issueIdValue),
    row('Module', escapeHtml(incident.module)),
    row('Feature', escapeHtml(incident.feature)),
    row('Environment', escapeHtml(environmentLabel)),
    row('Channel', escapeHtml(incident.channel)),
    row('Steps to Reproduce', stepsValue),
    row('Expected Result', escapeHtml(incident.expected_result)),
    row('Actual Result', escapeHtml(incident.actual_result)),
    row('Error Message (UI)', escapeHtml(incident.error_message)),
    row('Status Code', escapeHtml(incident.status_code)),
    row('Endpoint', escapeHtml(requestEndpoint)),
    row('Full URL', escapeHtml(requestEndpoint)),
    row('Timestamp', escapeHtml(timestamp)),
    row('Priority', escapeHtml(incident.priority)),
    row('Logs Attached', escapeHtml(incident.logs_attached)),
  ].join('');

  return `
<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#172B4D;line-height:1.6;">
  <p>Hi ${escapeHtml(applicationLabel)} Team,</p>
  <p>Hope you are doing well.</p>
  <p>${escapeHtml(incident.narrative_en)}</p>
  <p>Please find the issue details below:</p>
  <table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;max-width:640px;">
    <tr><td style="${LABEL_CELL_STYLE}">Field</td><td style="${CELL_STYLE}font-weight:bold;background:#F4F5F7;">Description</td></tr>
    ${rows}
  </table>
  <p>Response:</p>
  <pre style="background:#F4F5F7;border:1px solid #DFE1E6;border-radius:3px;padding:12px;overflow-x:auto;"><code>${escapeHtml(incident.response_body)}</code></pre>
  <p style="margin-top:24px;">
    ${escapeHtml(signature.fullName)}<br>
    ${escapeHtml(signature.role)}<br>
    ${escapeHtml(signature.phone)}<br>
    ${escapeHtml(signature.email)}
  </p>
</div>`.trim();
}

function buildTextBody(incident, ctx) {
  const { applicationLabel, environmentLabel, jiraIssueKey, requestEndpoint, timestamp, signature } = ctx;

  return [
    `Hi ${applicationLabel} Team,`,
    '',
    'Hope you are doing well.',
    '',
    incident.narrative_en,
    '',
    'Please find the issue details below:',
    '',
    `Issue ID: ${jiraIssueKey || 'N/A'}`,
    `Module: ${incident.module}`,
    `Feature: ${incident.feature}`,
    `Environment: ${environmentLabel}`,
    `Channel: ${incident.channel}`,
    'Steps to Reproduce:',
    ...(incident.steps_to_reproduce || []).map((s, i) => `  ${i + 1}. ${s}`),
    `Expected Result: ${incident.expected_result}`,
    `Actual Result: ${incident.actual_result}`,
    `Error Message (UI): ${incident.error_message}`,
    `Status Code: ${incident.status_code}`,
    `Endpoint: ${requestEndpoint || 'N/A'}`,
    `Full URL: ${requestEndpoint || 'N/A'}`,
    `Timestamp: ${timestamp}`,
    `Priority: ${incident.priority}`,
    `Logs Attached: ${incident.logs_attached}`,
    '',
    'Response:',
    incident.response_body,
    '',
    signature.fullName,
    signature.role,
    signature.phone,
    signature.email,
  ].join('\n');
}

const EMPTY_SIGNATURE = { fullName: '', role: '', phone: '', email: '' };

/* Shared by EmailChannel.deliver() and the previewIncidentEmail resolver so
   the two paths can never drift: whatever is previewed is exactly what gets
   sent. Does NOT enforce the "must have recipients" business rule — that is
   a send-time concern, not a composition concern, since a preview should
   still render even when no recipients are configured yet. */
async function composeIncidentEmail(payload) {
  const {
    incident, jiraIssueKey, jiraIssueUrl, releaseLabel, applicationLabel,
    environmentLabel, notificationKey, requestEndpoint, accountId,
  } = payload;

  if (!incident) {
    return { ok: false, error: 'Missing incident data.' };
  }

  const signatures = await loadSignatures();
  const signature = signatures.get(accountId) || null;
  const signaturePresent = !!(signature && signature.email);

  const directory = await loadDirectory();
  const recipients = directory.get(notificationKey) || [];

  const timestamp = incident.timestamp_gmt || new Date().toUTCString();
  const subject = `${releaseLabel} - ${jiraIssueKey} - ${environmentLabel} - ${incident.title}`;

  const ctx = {
    applicationLabel,
    environmentLabel,
    jiraIssueKey,
    jiraIssueUrl,
    requestEndpoint: requestEndpoint || 'N/A',
    timestamp,
    signature: signature || EMPTY_SIGNATURE,
  };

  const html = buildHtmlBody(incident, ctx);
  const text = buildTextBody(incident, ctx);
  const replyTo = signaturePresent ? signature.email : undefined;

  return { ok: true, subject, html, text, recipients, replyTo, signaturePresent };
}

class EmailChannel extends Channel {
  constructor() {
    super('Email');
  }

  async deliver(payload) {
    try {
      const composed = await composeIncidentEmail(payload);
      if (!composed.ok) {
        return composed;
      }

      const { subject, html, text, recipients, replyTo } = composed;

      if (!recipients || recipients.length === 0) {
        return { ok: false, error: `No recipients found for team "${payload.notificationKey}".` };
      }

      const from = process.env.EMAIL_FROM || 'qa-incidents@example.local';

      const provider = createEmailProvider();
      const providerResult = await provider.send({ from, to: recipients, subject, html, text, replyTo });

      if (!providerResult || !providerResult.ok) {
        return { ok: false, error: providerResult?.error || 'Email provider failed to send.' };
      }

      return { ok: true, recipients, providerResult };
    } catch (err) {
      console.error('EmailChannel.deliver error', err);
      return { ok: false, error: 'An unexpected error occurred while sending email.' };
    }
  }
}

export { EmailChannel, composeIncidentEmail };
