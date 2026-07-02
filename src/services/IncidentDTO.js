const PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'];

const STATES = { PENDING: 'PENDING', DONE: 'DONE', ERROR: 'ERROR' };

const CODES = {
  VALIDATION: 'VALIDATION',
  RATE_LIMIT: 'RATE_LIMIT',
  AI_ERROR: 'AI_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  INTERNAL: 'INTERNAL',
};

function clamp(str, max) {
  if (typeof str !== 'string') return '';
  return str.trim().slice(0, max);
}

function naIfMissing(val, max = 200) {
  if (val === null || val === undefined) return 'N/A';
  if (typeof val !== 'string') return 'N/A';
  const trimmed = val.trim();
  return trimmed.length === 0 ? 'N/A' : trimmed.slice(0, max);
}

function toIncidentDTO(obj) {
  if (!obj || typeof obj !== 'object') {
    // TEMP DEBUG
    console.error('DTO_VALIDATION_FAIL_V2', JSON.stringify({ received: obj, missingChecks: ['obj_is_object'] }));
    return null;
  }

  const title = clamp(obj.title, 200);
  const summary = clamp(obj.summary, 1000);
  const narrative_en = clamp(obj.narrative_en || '', 2000);

  if (!title || !summary || !narrative_en) {
    // TEMP DEBUG
    const missingChecks = [];
    if (!title) missingChecks.push('title');
    if (!summary) missingChecks.push('summary');
    if (!narrative_en) missingChecks.push('narrative_en');
    console.error('DTO_VALIDATION_FAIL_V2', JSON.stringify({ received: obj, missingChecks }));
    return null;
  }

  const rawPriority = typeof obj.priority === 'string' ? obj.priority.trim().toUpperCase() : '';
  let priority;
  if (PRIORITIES.includes(rawPriority)) {
    priority = rawPriority;
  } else {
    priority = 'MEDIUM';
    console.warn('Priority missing or invalid from AI, defaulting to MEDIUM');
  }

  if (!Array.isArray(obj.steps_to_reproduce)) {
    // TEMP DEBUG
    console.error('DTO_VALIDATION_FAIL_V2', JSON.stringify({ received: obj, missingChecks: ['steps_to_reproduce'] }));
    return null;
  }

  const steps = obj.steps_to_reproduce
    .filter((s) => typeof s === 'string' && s.trim().length > 0)
    .map((s) => clamp(s, 500));

  const module = naIfMissing(obj.module);
  const action = naIfMissing(obj.action);
  const scenario = naIfMissing(obj.scenario);
  const status_code = naIfMissing(obj.status_code);
  const error_message = naIfMissing(obj.error_message);
  const timestamp_gmt = obj.timestamp_gmt != null ? clamp(String(obj.timestamp_gmt), 200) || null : null;

  const feature = naIfMissing(obj.feature);
  const test_case = naIfMissing(obj.test_case);
  const channel = naIfMissing(obj.channel);
  const user_type = naIfMissing(obj.user_type);
  const expected_result = naIfMissing(obj.expected_result, 1000);
  const actual_result = naIfMissing(obj.actual_result, 1000);
  const error_code = naIfMissing(obj.error_code);
  const logs_attached = naIfMissing(obj.logs_attached);
  const additional_notes = naIfMissing(obj.additional_notes, 1000);
  const response_body = naIfMissing(obj.response_body, 4000);

  return {
    title, priority, summary, steps_to_reproduce: steps,
    narrative_en, module, action, scenario,
    timestamp_gmt, status_code, error_message,
    feature, test_case, channel, user_type,
    expected_result, actual_result, error_code,
    logs_attached, additional_notes, response_body,
  };
}

function ok(state, extra = {}) {
  return { ok: true, state, error: null, ...extra };
}

function fail(code, message) {
  return { ok: false, state: STATES.ERROR, data: null, error: { code, message } };
}

export { PRIORITIES, STATES, CODES, toIncidentDTO, ok, fail };
