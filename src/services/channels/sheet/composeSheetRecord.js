const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatStartDay(date) {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

function getInitials(fullName) {
  return String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase())
    .join('');
}

function buildComments({ applicationOwner, date, supportTeamKey, jiraIssueKey }) {
  const initials = getInitials(applicationOwner);
  const monthShort = MONTHS_EN[date.getMonth()];
  const day = date.getDate();
  return `${initials} ${monthShort}${day}: Issue found and reported to ${supportTeamKey || ''} ${jiraIssueKey || ''}`;
}

function composeSheetRecord(payload) {
  const {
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
    applicationOwner,
    qaLead,
    existingRowCount,
  } = payload;

  const now = new Date();

  return {
    sNo: (existingRowCount || 0) + 1, // overwritten by the provider with the real tracker row count
    group: applicationLabel,
    knownIssuePrevSG: knownIssue,
    releaseVersion: releaseLabel,
    applicationOwner,
    qaLead,
    assignedTo: assigneeDisplayName,
    status: supportTeam?.sheetStatus,
    application: applicationLabel,
    jiraIssue: jiraIssueKey,
    issueType: 'Bug',
    jiraNumber: jiraIssueKey,
    startDay: formatStartDay(now),
    tcsBlocked,
    issueDescription: incident?.summary,
    emailSubject,
    appSystem: applicationLabel,
    environment: environmentLabel,
    vsReviewer: assigneeDisplayName,
    endDay: '',
    impactReleaseSignoff: impactSignoff,
    blockingReleaseSignoff: blockingSignoff,
    comments: buildComments({
      applicationOwner,
      date: now,
      supportTeamKey: supportTeam?.value,
      jiraIssueKey,
    }),
  };
}

export { composeSheetRecord };
