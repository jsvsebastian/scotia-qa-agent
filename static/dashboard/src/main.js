import { invoke } from '@forge/bridge';
import './style.css';
import { OPTIONS } from './config/options.js';

let inProgress = false;
let jiraInProgress = false;

const INVOKE_TIMEOUT_MS = 30000;
const TIMEOUT_MESSAGE = 'Operation timed out. Please try again.';

function invokeWithTimeout(promise, ms = INVOKE_TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), ms)),
  ]);
}

/* ── Channel state ── */
const channels = { jira: true, email: true, excel: true };

/* ── Single source of truth for both live previews (Jira + Email). Every
   render call reads straight from here plus the current DOM/select state —
   never from a snapshot captured at Gemini-DONE time. ── */
const state = {
  assigneeAccountId: null,
  incident: null,
  jiraIssueKey: null,
  jiraIssueUrl: null,
};

const ASSIGNEE_DEBOUNCE_MS = 300;
let assigneeDebounceId = null;
let assigneeRequestId = 0;

const PREVIEW_DEBOUNCE_MS = 300;
let previewDebounceId = null;
let emailPreviewRequestId = 0;

const ISSUE_ID_PLACEHOLDER = '(will be filled when ticket is created)';

function setupChannelToggles() {
  const toggleMap = { 'ch-jira': 'jira', 'ch-email': 'email', 'ch-excel': 'excel' };
  Object.entries(toggleMap).forEach(([id, key]) => {
    const btn = document.getElementById(id);
    btn.addEventListener('click', () => {
      channels[key] = !channels[key];
      btn.classList.toggle('active', channels[key]);
      btn.setAttribute('aria-pressed', String(channels[key]));
    });
  });
}

/* ── Next button gating: enabled once all required Step 1 fields are filled ── */
function evaluateNextEnabled() {
  const narrativeOk = document.getElementById('narrativa').value.trim() !== '';
  const applicationOk = document.getElementById('aplicacion').value !== '';
  const environmentOk = document.getElementById('entorno').value !== '';
  const releaseOk = document.getElementById('release').value !== '';
  const valid = narrativeOk && applicationOk && environmentOk && releaseOk;
  if (!inProgress) document.getElementById('btnEstructurar').disabled = !valid;
  return valid;
}

function setupNextGating() {
  ['narrativa', 'aplicacion', 'entorno', 'release'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('input', evaluateNextEnabled);
    el.addEventListener('change', evaluateNextEnabled);
  });
}

/* ── Tab switching ── */
function setupTabs() {
  const tabs = document.querySelectorAll('.ak-tab');
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateTab(tab);
      }
      const tabList = Array.from(tabs);
      const idx = tabList.indexOf(tab);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const next = e.key === 'ArrowRight' ? (idx + 1) % tabList.length : (idx - 1 + tabList.length) % tabList.length;
        tabList[next].focus();
      }
    });
  });
}

function activateTab(tab) {
  const tabBar = tab.closest('.ak-tab-bar');
  tabBar.querySelectorAll('.ak-tab').forEach((t) => {
    t.classList.remove('active');
    t.setAttribute('aria-selected', 'false');
    t.setAttribute('tabindex', '-1');
    const panel = document.getElementById(t.getAttribute('aria-controls'));
    panel.classList.add('hidden');
  });
  tab.classList.add('active');
  tab.setAttribute('aria-selected', 'true');
  tab.setAttribute('tabindex', '0');
  const panel = document.getElementById(tab.getAttribute('aria-controls'));
  panel.classList.remove('hidden');

  if (tab.id === 'tab-email') {
    renderEmailPreview();
  }
}

const PRIORITY_COLORS = {
  HIGH: '#DE350B',
  MEDIUM: '#FFAB00',
  LOW: '#00875A',
};

function getElements() {
  return {
    btn: document.getElementById('btnEstructurar'),
    btnLabel: document.querySelector('#btnEstructurar .ak-button__label'),
    spinner: document.querySelector('#btnEstructurar .ak-spinner'),
    result: document.getElementById('resultado'),
    narrative: document.getElementById('narrativa'),
    application: document.getElementById('aplicacion'),
    environment: document.getElementById('entorno'),
    release: document.getElementById('release'),
    step2: document.getElementById('step2'),
    btnJira: document.getElementById('btnCreateJira'),
    jiraNote: document.getElementById('jiraNote'),
  };
}

/* ── Create button gating: enabled only while a valid Gemini DTO is in hand ── */
function setCreateEnabled(enabled) {
  document.getElementById('btnCreateJira').disabled = !enabled;
}

/* ── Create also requires a support team (Jira project) and a resolved
   assignee accountId, on top of the existing valid-Gemini-DTO rule. ── */
function evaluateCreateEnabled() {
  const supportTeamOk = document.getElementById('supportTeam').value !== '';
  const assigneeOk = state.assigneeAccountId != null;
  setCreateEnabled(state.incident != null && supportTeamOk && assigneeOk);
}

function onGeminiSuccess(els, dto) {
  state.incident = dto;
  state.jiraIssueKey = null;
  state.jiraIssueUrl = null;
  refreshPreviewsNow();
  evaluateCreateEnabled();

  const previewContainer = document.getElementById('previewContainer');
  previewContainer.classList.remove('hidden');
  activateTab(document.getElementById('tab-jira'));
}

function onGeminiFailure() {
  state.incident = null;
  setCreateEnabled(false);
}

function setLoading(els, loading) {
  if (loading) {
    els.btn.disabled = true;
    els.btn.classList.add('is-loading');
    els.btnLabel.textContent = 'Processing...';
  } else {
    clearProcessingState(els);
  }
}

/* ── Single point of truth for leaving the "Processing..." state.
   Every exit path from pollForResult (DONE, ERROR, timeout) and the
   synchronous DONE branch in triggerDeploymentOrchestration must call
   this so the spinner/status bar can never get stuck. ── */
function clearProcessingState(els) {
  inProgress = false;
  els.btn.classList.remove('is-loading');
  els.btnLabel.textContent = 'Next';
  hideStatus();
  evaluateNextEnabled();
}

function revealStep2(els) {
  els.step2.classList.remove('hidden');
}

function scrollResultIntoView(container) {
  requestAnimationFrame(() => {
    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function showStatus(text) {
  const banner = document.getElementById('statusBanner');
  document.getElementById('statusText').textContent = text;
  banner.classList.remove('hidden');
}

function hideStatus() {
  document.getElementById('statusBanner').classList.add('hidden');
}

/* ── LIVE previews: both functions take no arguments and read straight from
   `state` (the Gemini DTO) plus the current form state (support team,
   request/response endpoints) on every call. They are re-invoked on every
   trigger that could change what they show — see refreshPreviewsNow /
   refreshPreviewsDebounced and their call sites — so neither preview can
   ever go stale relative to the form. ── */

/* ── Jira preview: must mirror ONLY what JiraChannel.buildAdf() puts in the
   ticket description (see src/services/channels/JiraChannel.js), plus the
   Project row so the user can see where the ticket will be filed. Anything
   not in that ADF (Feature, Test Case, Channel, User Type, Expected/Actual
   Result, Error Code, Logs Attached, Additional Notes) is email-only and
   must not appear here. ── */
function renderJiraPreview() {
  const container = document.getElementById('resultado');
  const dto = state.incident;
  if (!container || !dto) return;

  const color = PRIORITY_COLORS[dto.priority] || '#6B778C';
  const steps = (dto.steps_to_reproduce || [])
    .map((s) => `<li>${escapeHtml(s)}</li>`)
    .join('');

  const environmentLabel = getSelectedLabel('entorno') || 'N/A';
  const requestEndpoint = document.getElementById('requestEndpoint')?.value || 'N/A';
  const responseEndpoint = document.getElementById('responseEndpoint')?.value || 'N/A';
  const supportTeam = getSelectedSupportTeam();
  const projectLabel = supportTeam?.jiraProject || 'Select a Report to team';

  const fieldRow = (label, value) =>
    `<div class="ak-incident__row">
      <span class="ak-incident__key">${escapeHtml(label)}</span>
      <span class="ak-incident__value">${escapeHtml(value || 'N/A')}</span>
    </div>`;

  container.innerHTML = `
    <div class="ak-message--success ak-incident">
      <div class="ak-incident__row">
        <span class="ak-incident__key">Title</span>
        <span class="ak-incident__value">${escapeHtml(dto.title)}</span>
        <span class="ak-badge--${escapeHtml(dto.priority)}" style="background:${color}">${escapeHtml(dto.priority)}</span>
      </div>
      <div class="ak-incident__narrative" style="margin:8px 0;padding:8px 12px;background:#f4f5f7;border-left:3px solid #0065FF;border-radius:3px;font-style:italic;line-height:1.5;">
        ${escapeHtml(dto.narrative_en || dto.summary)}
      </div>
      <div class="ak-incident__grid" style="display:grid;grid-template-columns:1fr 1fr;gap:0;">
        ${fieldRow('Project', projectLabel)}
        ${fieldRow('Issue ID', ISSUE_ID_PLACEHOLDER)}
        ${fieldRow('Module', dto.module)}
        ${fieldRow('Action', dto.action)}
        ${fieldRow('Scenario', dto.scenario)}
        ${fieldRow('Timestamp', dto.timestamp_gmt || 'Will be set at creation')}
        ${fieldRow('Environment', environmentLabel)}
        ${fieldRow('Endpoint / URL', requestEndpoint)}
        ${fieldRow('Status Code', dto.status_code)}
        ${fieldRow('Error Message (UI/API)', dto.error_message)}
        ${fieldRow('Response', responseEndpoint)}
      </div>
      <div class="ak-incident__row">
        <span class="ak-incident__key">Steps to reproduce</span>
        <ol class="ak-steps">${steps}</ol>
      </div>
    </div>
  `;
}

/* ── Email preview: the body/subject/recipients markup is rendered from the
   backend's previewIncidentEmail resolver, which reuses the exact same
   composition helper as EmailChannel.deliver(). Never build that markup
   locally here — that would let this preview drift from what actually gets
   sent. Recipients come from the selected support team's notificationKey
   (NOT the application); previewIncidentEmail is only called once a team is
   selected, so an unselected team never triggers a wasted backend call or a
   misleading "no recipients" message. ── */
function paintEmailPreviewResult(data) {
  const container = document.getElementById('emailPreview');

  if (!data.ok) {
    renderError(container, data.error || 'Unable to load email preview.');
    return;
  }

  const recipientsText = data.recipients && data.recipients.length
    ? data.recipients.join(', ')
    : 'No recipients found for this team.';

  const replyToText = data.replyTo || 'Not set — user has no signature registered';

  container.innerHTML = `
    <div class="ak-email-preview">
      <div class="ak-email-preview__meta">
        <div><strong>To:</strong> ${escapeHtml(recipientsText)}</div>
        <div><strong>Reply-To:</strong> ${escapeHtml(replyToText)}</div>
        <div><strong>Subject:</strong> ${escapeHtml(data.subject || '')}</div>
      </div>
      <div class="ak-email-preview__body">${data.html || ''}</div>
    </div>
  `;
}

async function renderEmailPreview() {
  const container = document.getElementById('emailPreview');
  if (!container) return;

  const dto = state.incident;
  if (!dto) {
    container.innerHTML = '<p class="ak-coming-soon">Run the AI structuring first to preview the email.</p>';
    return;
  }

  const supportTeam = getSelectedSupportTeam();
  if (!supportTeam) {
    container.innerHTML = `
      <div class="ak-email-preview">
        <div class="ak-email-preview__meta">
          <div><strong>To:</strong> (select a team to see recipients)</div>
        </div>
      </div>
      <p class="ak-coming-soon">Select a Report to team above to preview the full email.</p>
    `;
    return;
  }

  const requestId = ++emailPreviewRequestId;

  const app = getSelectedApp();
  const payload = {
    notificationKey: supportTeam.notificationKey,
    releaseLabel: getSelectedLabel('release'),
    applicationLabel: app?.label,
    environmentLabel: getSelectedLabel('entorno'),
    requestEndpoint: document.getElementById('requestEndpoint')?.value || '',
    responseEndpoint: document.getElementById('responseEndpoint')?.value || '',
    incident: dto,
    jiraIssueKey: state.jiraIssueKey || ISSUE_ID_PLACEHOLDER,
    jiraIssueUrl: state.jiraIssueUrl || '#',
  };

  let result;
  try {
    result = await invoke('previewIncidentEmail', payload);
  } catch (err) {
    if (requestId !== emailPreviewRequestId) return; // superseded by a newer render
    renderError(container, 'Unable to load email preview.');
    return;
  }

  if (requestId !== emailPreviewRequestId) return; // superseded by a newer render
  paintEmailPreviewResult(result);
}

/* ── Fires both live previews. `Now` for immediate triggers (team dropdown),
   `Debounced` for high-frequency triggers (typing into the endpoint
   inputs). ── */
function refreshPreviewsNow() {
  renderJiraPreview();
  renderEmailPreview();
}

function refreshPreviewsDebounced() {
  clearTimeout(previewDebounceId);
  previewDebounceId = setTimeout(refreshPreviewsNow, PREVIEW_DEBOUNCE_MS);
}

function renderError(container, message) {
  container.innerHTML = `
    <div class="ak-message--error">
      <p>${escapeHtml(message)}</p>
    </div>
  `;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 60000;

/* ── Module-level poll state ── */
let pollIntervalId = null;
let pollStartedAt = 0;
let pollTickCount = 0;

function stopPolling() {
  if (pollIntervalId !== null) {
    clearInterval(pollIntervalId);
    pollIntervalId = null;
  }
}

async function doPollTick(els, jobId) {
  const tick = pollTickCount++;

  if (Date.now() - pollStartedAt >= POLL_TIMEOUT_MS) {
    stopPolling();
    clearProcessingState(els);
    renderError(els.result, TIMEOUT_MESSAGE);
    scrollResultIntoView(els.result);
    onGeminiFailure();
    console.log('POLL_ERROR', { jobId, error: 'TIMEOUT' });
    return;
  }

  let status;
  try {
    status = await invoke('consultarEstado', { jobId });
  } catch (err) {
    // Transient network error — let the timeout policy decide when to give up.
    console.log('POLL_ERROR', { jobId, error: err?.message || String(err) });
    return;
  }

  console.log('POLL_TICK', { tick, jobId, status });

  if (!status.ok && status.error) {
    stopPolling();
    clearProcessingState(els);
    renderError(els.result, status.error.message);
    scrollResultIntoView(els.result);
    onGeminiFailure();
    console.log('POLL_ERROR', { jobId, error: status.error.message });
    return;
  }

  if (status.state === 'DONE' && status.data) {
    stopPolling();
    clearProcessingState(els);
    onGeminiSuccess(els, status.data);
    // WORKAROUND: force-hide the Next spinner/banner now that the AI result has painted.
    els.spinner.style.display = 'none';
    els.btn.classList.remove('is-loading', 'active', 'visible');
    const doneStatusBanner = document.getElementById('statusBanner');
    doneStatusBanner.style.display = 'none';
    doneStatusBanner.classList.remove('active', 'visible');
    scrollResultIntoView(els.result);
    console.log('POLL_DONE', { jobId, hasIncident: !!status.data });
    return;
  }

  if (status.state === 'ERROR') {
    stopPolling();
    clearProcessingState(els);
    renderError(els.result, status.error?.message || 'An unexpected error occurred.');
    scrollResultIntoView(els.result);
    onGeminiFailure();
    console.log('POLL_ERROR', { jobId, error: status.error?.message });
    return;
  }
}

/* First call is immediate (no leading sleep). setInterval drives subsequent
   ticks every 2s. The module-level id lets any exit path cancel via
   stopPolling(), regardless of which async branch reaches it first. */
function startPolling(els, jobId) {
  stopPolling();
  pollStartedAt = Date.now();
  pollTickCount = 0;
  doPollTick(els, jobId);
  pollIntervalId = setInterval(() => doPollTick(els, jobId), POLL_INTERVAL_MS);
}

async function triggerDeploymentOrchestration() {
  const els = getElements();
  if (els.btn.disabled || inProgress) return;

  console.log('NEXT_CLICK_START', new Date().toISOString());

  inProgress = true;
  setLoading(els, true);
  els.result.innerHTML = '';

  // Payload intentionally excludes requestEndpoint/responseEndpoint — those are
  // entered in step 2 after AI structuring and must never reach the AI.
  const payload = {
    narrative: els.narrative.value,
    application: els.application.value,
    environment: els.environment.value,
    release: els.release.value,
  };

  let response;
  try {
    response = await invoke('estructurarIncidente', payload);
  } catch (err) {
    clearProcessingState(els);
    renderError(els.result, 'Unable to connect to the service. Please try again later.');
    revealStep2(els);
    scrollResultIntoView(els.result);
    onGeminiFailure();
    return;
  }

  console.log('AI_INVOKE_RETURNED', { jobId: response?.jobId });

  if (!response.ok) {
    clearProcessingState(els);
    renderError(els.result, response.error?.message || 'An unexpected error occurred.');
    revealStep2(els);
    scrollResultIntoView(els.result);
    onGeminiFailure();
    return;
  }

  if (response.state === 'DONE' && response.data) {
    clearProcessingState(els);
    onGeminiSuccess(els, response.data);
    // WORKAROUND: force-hide the Next spinner/banner now that the AI result has painted.
    els.spinner.style.display = 'none';
    els.btn.classList.remove('is-loading', 'active', 'visible');
    const doneStatusBanner = document.getElementById('statusBanner');
    doneStatusBanner.style.display = 'none';
    doneStatusBanner.classList.remove('active', 'visible');
    revealStep2(els);
    scrollResultIntoView(els.result);
    return;
  }

  if (response.state === 'PENDING' && response.jobId) {
    revealStep2(els);
    startPolling(els, response.jobId);
    // Spinner stays active — startPolling owns cleanup via clearProcessingState.
    return;
  }

  clearProcessingState(els);
  renderError(els.result, 'Received an unexpected response. Please try again.');
  revealStep2(els);
  scrollResultIntoView(els.result);
  onGeminiFailure();
}

function getSelectedLabel(selectId) {
  const el = document.getElementById(selectId);
  return el.options[el.selectedIndex]?.text || '';
}

function getSelectedApp() {
  const el = document.getElementById('aplicacion');
  const val = el.value;
  return OPTIONS.applications.find((a) => a.value === val);
}

function setupJiraButton() {
  const els = getElements();
  els.btnJira.addEventListener('click', () => handleCreateClick(els));
}

function setupSupportTeamGating() {
  document.getElementById('supportTeam').addEventListener('change', evaluateCreateEnabled);
  // Both previews depend on the selected team (Jira: Project row; Email:
  // recipients), so refresh them immediately — no debounce, this is a dropdown.
  document.getElementById('supportTeam').addEventListener('change', refreshPreviewsNow);
}

/* ── Endpoint inputs feed both previews live too (Jira: Endpoint/URL +
   Response rows; Email: body rows), debounced since they're free-text
   typing. ── */
function setupLivePreviewInputs() {
  ['requestEndpoint', 'responseEndpoint'].forEach((id) => {
    document.getElementById(id).addEventListener('input', refreshPreviewsDebounced);
  });
}

function getSelectedSupportTeam() {
  const val = document.getElementById('supportTeam').value;
  if (!val) return null;
  return OPTIONS.supportTeams.find((t) => t.value === val) || null;
}

function getSelectedSupportTeamJiraProject() {
  const team = getSelectedSupportTeam();
  return team ? team.jiraProject : null;
}

/* ── Assignee search (Control 2): type-ahead backed by the
   searchAssignableUsers resolver, debounced 300ms. ── */
function setupAssigneeSearch() {
  const input = document.getElementById('assigneeSearch');
  const hidden = document.getElementById('assigneeAccountId');
  const list = document.getElementById('assigneeSuggestions');

  const closeList = () => {
    list.classList.add('hidden');
    list.innerHTML = '';
  };

  const renderMessage = (text) => {
    list.innerHTML = '';
    const item = document.createElement('li');
    item.className = 'ak-autocomplete__empty';
    item.textContent = text;
    list.appendChild(item);
    list.classList.remove('hidden');
  };

  const selectUser = (user) => {
    input.value = user.displayName;
    state.assigneeAccountId = user.accountId;
    hidden.value = user.accountId;
    closeList();
    evaluateCreateEnabled();
  };

  const renderResults = (users) => {
    if (users.length === 0) {
      renderMessage('No users found');
      return;
    }

    list.innerHTML = '';
    users.forEach((user) => {
      const item = document.createElement('li');
      item.className = 'ak-autocomplete__item';
      item.innerHTML = `
        <span class="ak-autocomplete__item-name">${escapeHtml(user.displayName || '')}</span>
        ${user.email ? `<span class="ak-autocomplete__item-email">${escapeHtml(user.email)}</span>` : ''}
      `;
      item.addEventListener('click', () => selectUser(user));
      list.appendChild(item);
    });
    list.classList.remove('hidden');
  };

  const runSearch = async (query, jiraProject) => {
    const requestId = ++assigneeRequestId;
    renderMessage('Searching...');

    let result;
    try {
      result = await invoke('searchAssignableUsers', { query, jiraProject });
    } catch {
      if (requestId !== assigneeRequestId) return;
      renderMessage('Search failed. Try again.');
      return;
    }

    if (requestId !== assigneeRequestId) return; // superseded by a newer search

    if (!result || !result.ok) {
      renderMessage('Search failed. Try again.');
      return;
    }

    renderResults(result.users || []);
  };

  input.addEventListener('input', () => {
    // Editing after a selection invalidates it until a new one is picked.
    state.assigneeAccountId = null;
    hidden.value = '';
    evaluateCreateEnabled();

    clearTimeout(assigneeDebounceId);
    assigneeRequestId++; // cancel any in-flight search for the previous query

    const query = input.value.trim();
    if (!query) {
      closeList();
      return;
    }

    const jiraProject = getSelectedSupportTeamJiraProject();
    if (!jiraProject) {
      renderMessage('Select a support team first.');
      return;
    }

    assigneeDebounceId = setTimeout(() => runSearch(query, jiraProject), ASSIGNEE_DEBOUNCE_MS);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeList();
  });

  document.addEventListener('click', (e) => {
    if (e.target !== input && !list.contains(e.target)) {
      closeList();
    }
  });

  document.getElementById('supportTeam').addEventListener('change', () => {
    // Assignable users differ per project — a stale selection/text from a
    // different support team's assignee pool must not carry over.
    assigneeRequestId++;
    clearTimeout(assigneeDebounceId);
    input.value = '';
    state.assigneeAccountId = null;
    hidden.value = '';
    closeList();
    evaluateCreateEnabled();
  });
}

async function handleCreateClick(els) {
  if (els.btnJira.disabled || jiraInProgress) return;

  const notesContainer = document.getElementById('channelNotes');
  notesContainer.innerHTML = '';
  els.jiraNote.textContent = '';
  els.jiraNote.className = 'ak-note hidden';
  hideStatus();

  if (!channels.jira && !channels.email && !channels.excel) {
    els.jiraNote.textContent = 'Select at least one delivery channel.';
    els.jiraNote.className = 'ak-note ak-note--warning';
    return;
  }

  if (!channels.jira && !channels.email) {
    els.jiraNote.textContent = 'Select at least one active channel (Jira or Email).';
    els.jiraNote.className = 'ak-note ak-note--warning';
    if (channels.excel) appendChannelNote(notesContainer, 'OnShore Issue Tracker requires a Jira ticket; none was created.');
    return;
  }

  if (!state.incident) {
    els.jiraNote.textContent = 'No incident data available. Run the AI structuring first.';
    els.jiraNote.className = 'ak-note';
    return;
  }

  const app = getSelectedApp();
  if (!app) {
    els.jiraNote.textContent = 'Please select an application.';
    els.jiraNote.className = 'ak-note';
    return;
  }

  // Payload is recomputed fresh from the DOM on every "Create" attempt.
  const releaseLabel = getSelectedLabel('release');
  const applicationLabel = app.label;
  const environmentLabel = getSelectedLabel('entorno');
  const requestEndpoint = document.getElementById('requestEndpoint').value;
  const responseEndpoint = document.getElementById('responseEndpoint').value;
  // The ticket is filed — and recipients are resolved — from the SELECTED SUPPORT
  // TEAM, not the application. The application only supplies descriptive text.
  const supportTeam = getSelectedSupportTeam();
  const jiraProject = supportTeam?.jiraProject || null;
  const assigneeAccountId = state.assigneeAccountId;

  jiraInProgress = true;
  els.btnJira.disabled = true;
  els.btnJira.querySelector('.ak-button__label').textContent = 'Creating...';

  let jiraResult = null;

  try {
    if (channels.jira) {
      showStatus('Creating Jira ticket...');

      try {
        jiraResult = await invokeWithTimeout(invoke('createJiraTicket', {
          jiraProject, assigneeAccountId, releaseLabel, applicationLabel, environmentLabel,
          requestEndpoint, responseEndpoint, incident: state.incident,
        }));
      } catch (err) {
        jiraResult = { ok: false, error: err?.message === 'TIMEOUT' ? TIMEOUT_MESSAGE : 'Unable to connect to Jira.' };
      }

      if (!jiraResult.ok) {
        els.jiraNote.textContent = jiraResult.error || 'Failed to create ticket';
        els.jiraNote.className = 'ak-note ak-note--error';
        if (channels.excel) appendChannelNote(notesContainer, 'OnShore Issue Tracker requires a Jira ticket; none was created.');
        return;
      }

      els.jiraNote.innerHTML = `Ticket created: <a href="${escapeHtml(jiraResult.url)}" target="_blank">${escapeHtml(jiraResult.key)}</a>`;
      els.jiraNote.className = 'ak-note ak-note--success';
      if (jiraResult.assigneeWarning) {
        appendChannelNote(notesContainer, 'Ticket created but could not be assigned to the selected user.');
      }
      state.jiraIssueKey = jiraResult.key;
      state.jiraIssueUrl = jiraResult.url;
      renderEmailPreview();
    }

    if (channels.email) {
      showStatus('Sending email...');

      let emailResult;
      try {
        emailResult = await invokeWithTimeout(invoke('sendIncidentEmail', {
          notificationKey: supportTeam?.notificationKey,
          releaseLabel,
          applicationLabel,
          environmentLabel,
          requestEndpoint,
          responseEndpoint,
          incident: state.incident,
          jiraIssueKey: jiraResult?.key || 'N/A',
          jiraIssueUrl: jiraResult?.url || '#',
        }).then((r) => ({ ...r })));
        console.log('CREATE_EMAIL_RETURNED', emailResult);
      } catch (err) {
        emailResult = {
          ok: false,
          error: err?.message === 'TIMEOUT'
            ? 'Email sending timed out. The ticket was created; please verify email delivery.'
            : 'Unable to connect to email service.',
        };
      }

      if (emailResult.ok) {
        appendChannelNote(notesContainer, `Email sent to ${emailResult.recipients?.length || 0} recipients.`);
        renderEmailPreview();
      } else {
        appendChannelNote(notesContainer, emailResult.error || 'Failed to send email.');
      }
    }

    if (channels.excel) {
      if (jiraResult?.ok) {
        showStatus('Adding to OnShore Issue Tracker...');

        let subjectResult;
        try {
          subjectResult = await invoke('previewIncidentEmail', {
            notificationKey: supportTeam?.notificationKey,
            releaseLabel,
            applicationLabel,
            environmentLabel,
            requestEndpoint,
            responseEndpoint,
            incident: state.incident,
            jiraIssueKey: jiraResult.key,
            jiraIssueUrl: jiraResult.url,
          });
        } catch {
          subjectResult = null;
        }
        const emailSubject = subjectResult?.ok ? subjectResult.subject : '';

        let sheetResult;
        try {
          sheetResult = await invokeWithTimeout(invoke('appendIncidentToSheet', {
            incident: state.incident,
            jiraIssueKey: jiraResult.key,
            applicationLabel,
            releaseLabel,
            environmentLabel,
            supportTeam,
            assigneeDisplayName: document.getElementById('assigneeSearch').value,
            knownIssue: document.getElementById('knownIssue').value,
            tcsBlocked: document.getElementById('tcsBlocked').value,
            impactSignoff: document.getElementById('impactSignoff').value,
            blockingSignoff: document.getElementById('blockingSignoff').value,
            emailSubject,
          }));
        } catch (err) {
          sheetResult = {
            ok: false,
            error: err?.message === 'TIMEOUT' ? TIMEOUT_MESSAGE : 'Unable to connect to sheet service.',
          };
        }

        if (sheetResult.ok) {
          appendChannelNote(notesContainer, 'Added to OnShore Issue Tracker (mock).');
        } else {
          appendChannelNote(notesContainer, sheetResult.error || 'Failed to add to OnShore Issue Tracker.');
        }
      } else {
        appendChannelNote(notesContainer, 'OnShore Issue Tracker requires a Jira ticket; none was created.');
      }
    }
  } catch (err) {
    els.jiraNote.textContent = 'An unexpected error occurred. Please try again.';
    els.jiraNote.className = 'ak-note ak-note--error';
  } finally {
    jiraInProgress = false;
    // Explicit clear: the banner must never be left showing "Sending email..."
    // regardless of how the try block above exited.
    document.getElementById('statusText').textContent = '';
    hideStatus();
    els.btnJira.querySelector('.ak-button__label').textContent = 'Create';
    evaluateCreateEnabled();
  }
}

function appendChannelNote(container, text) {
  const p = document.createElement('p');
  p.className = 'ak-note ak-note--info';
  p.textContent = text;
  container.appendChild(p);
}

function populateSelect(selectElement, items) {
  items.forEach(({ value, label }) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    selectElement.appendChild(option);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  populateSelect(document.getElementById('aplicacion'), OPTIONS.applications);
  populateSelect(document.getElementById('entorno'), OPTIONS.environments);
  populateSelect(document.getElementById('release'), OPTIONS.releases);
  populateSelect(document.getElementById('supportTeam'), OPTIONS.supportTeams);
  setupChannelToggles();
  setupTabs();
  setupJiraButton();
  setupSupportTeamGating();
  setupLivePreviewInputs();
  setupAssigneeSearch();
  setupNextGating();
  evaluateNextEnabled();
  setCreateEnabled(false);
});

window.triggerDeploymentOrchestration = triggerDeploymentOrchestration;

async function runDiagnostics() {
  try {
    const r = await invoke('jiraDiagnostics');
    document.getElementById('diagOut').textContent = JSON.stringify(r, null, 2);
  } catch (e) {
    document.getElementById('diagOut').textContent = 'ERROR: ' + (e && e.message ? e.message : String(e));
  }
}
window.runDiagnostics = runDiagnostics;
