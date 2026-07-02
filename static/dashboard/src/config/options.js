export const OPTIONS = {
  applications: [
    { value: 'eteller', label: 'eTeller', jiraProject: 'ETELLER', notificationKey: 'etellerTeam' },
    { value: 'iap',     label: 'IAP',     jiraProject: 'IAP',     notificationKey: 'iapTeam' },
    { value: 'cms',     label: 'CMS',     jiraProject: 'CMS',     notificationKey: 'cmsTeam' },
  ],
  environments: [
    { value: 'FQ01D', label: 'FQ01D' },
    { value: 'FQ01H', label: 'FQ01H' },
    { value: 'FQ01T', label: 'FQ01T' },
    { value: 'FQ02D', label: 'FQ02D' },
    { value: 'FQ02H', label: 'FQ02H' },
    { value: 'FQ02T', label: 'FQ02T' },
  ],
  releases: [
    { value: 'R26.03', label: 'R26.03' },
    { value: 'R26.05', label: 'R26.05' },
    { value: 'R26.09', label: 'R26.09' },
  ],
  supportTeams: [
    { value: 'etellerSupport', label: 'etellerSupport', jiraProject: 'ETELLER', notificationKey: 'etellerSupport', sheetStatus: 'Under investigation by Dev team' },
    { value: 'iapSupport',     label: 'iapSupport',     jiraProject: 'IAP',     notificationKey: 'iapSupport',     sheetStatus: 'Under investigation by Dev team' },
    { value: 'cmsSupport',     label: 'cmsSupport',     jiraProject: 'CMS',     notificationKey: 'cmsSupport',     sheetStatus: 'Under investigation by Dev team' },
    { value: 'sgSupport',      label: 'SGsupport',      jiraProject: 'SGSUP',   notificationKey: 'sgSupport',      sheetStatus: 'Under investigation by VS team' },
    { value: 'techOpsSupport', label: 'TechOps support', jiraProject: 'TEC',    notificationKey: 'techOpsSupport', sheetStatus: 'Under investigation by TechOps' },
  ],
};
