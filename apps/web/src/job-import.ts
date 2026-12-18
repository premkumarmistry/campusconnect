export const jobTypes = ['Full-time', 'Internship', 'Apprenticeship'];
export const limits = { company: 120, title: 160, location: 120, destinationUrl: 2048, sourceText: 12000 };

export function applicationUrl(input: string) {
  try {
    const url = new URL(input);
    const host = url.hostname.toLowerCase();
    const publicDomain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)
      && !/\.(?:localhost|local|internal|test|invalid|example)$/.test(host);
    if (url.protocol === 'https:' && !url.username && !url.password && publicDomain
      && url.href.length <= limits.destinationUrl) return url.href;
  } catch {
    return undefined;
  }
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const longMonths = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function normalizeDeadline(value: string) {
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const numeric = value.match(/^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/);
  const written = value.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})$/i);
  let year = '';
  let month = '';
  let day = '';
  if (iso) {
    [, year, month, day] = iso;
  } else if (numeric) {
    [, day, , month, year] = numeric;
  } else if (written) {
    const monthName = written[2].toLowerCase();
    const index = months.includes(monthName) ? months.indexOf(monthName) : longMonths.indexOf(monthName);
    if (index < 0) return '';
    day = written[1];
    month = String(index + 1);
    year = written[3];
  } else {
    return '';
  }
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : '';
}

const labelAliases = {
  company: ['company', 'company name', 'employer', 'organization', 'organisation'],
  title: ['job title', 'job role', 'role', 'designation', 'position', 'title'],
  location: ['location', 'job location', 'work location'],
  jobType: ['job type', 'employment type', 'type'],
  deadline: ['application deadline', 'deadline', 'apply by', 'last date', 'last date to apply'],
  destinationUrl: ['application link', 'application url', 'registration link', 'apply link', 'apply here', 'apply'],
};

const reviewAliases = {
  'Description': ['job description', 'description', 'responsibilities'],
  'Departments': ['eligible departments', 'eligible branches', 'branches', 'department', 'branch'],
  'Graduation batches': ['eligible batches', 'batch', 'batch year', 'graduation year', 'passing year'],
  'Minimum CGPA': ['minimum cgpa', 'cgpa', 'required cgpa'],
  'Academic percentage': ['minimum percentage', 'academic percentage', 'percentage'],
  'Backlogs': ['backlogs', 'active backlogs', 'backlog restrictions'],
  'Required skills': ['skills required', 'required skills', 'mandatory skills', 'technical skills'],
  'Preferred skills': ['preferred skills', 'nice to have'],
  'Salary': ['salary', 'ctc', 'package', 'salary package', 'compensation'],
  'Stipend': ['stipend', 'internship stipend'],
  'Recruitment stages': ['selection process', 'recruitment stages', 'interview rounds'],
  'Instructions': ['instructions', 'important instructions', 'notes'],
  'Service agreement': ['bond', 'service agreement', 'service bond'],
};

function readLabels(source: string) {
  const labels = new Map<string, string[]>();
  for (const line of source.split(/\r?\n/)) {
    const stripped = line.trim().replace(/^[^\p{L}\p{N}*_~]+/u, '')
      .replace(/^([*_~]+)(.+)\1$/, '$2').replace(/^[*_~]+\s*/, '');
    const match = stripped.match(/^([a-z][a-z\s]{0,35})[*_~]*\s*(?::|：|\s[-–—]\s)\s*(.+)$/i);
    if (!match) continue;
    const label = match[1].trim().toLowerCase().replace(/\s+/g, ' ');
    const value = match[2].trim().replace(/^([*_~]+)(.+)\1$/, '$2').replace(/^[*_~]+\s+/, '').trim();
    if (value) labels.set(label, [...new Set([...(labels.get(label) || []), value])]);
  }
  return labels;
}

export function reviewAdvertisement(source: string) {
  const labels = readLabels(source);
  const result = Object.entries({ ...labelAliases, ...reviewAliases }).map(([field, aliases]) => {
    const values = [...new Set(aliases.flatMap(alias => labels.get(alias) || []))];
    const status = values.length > 1 ? 'Conflicting labels' : values.length === 0 ? 'Missing' :
      field === 'deadline' && !normalizeDeadline(values[0]) ? 'Unrecognized date' :
      field === 'destinationUrl' && !applicationUrl(values[0].replace(/^<|>$/g, '')) ? 'Unrecognized link' : 'Explicit label';
    return { field, values, status };
  });
  return result;
}

export function extractJobFields(source: string) {
  const review = reviewAdvertisement(source);
  const value = (key: keyof typeof labelAliases, max: number) => {
    const entry = review.find(item => item.field === key);
    return entry?.status === 'Explicit label' && entry.values[0].length <= max ? entry.values[0] : '';
  };
  const type = value('jobType', 32).toLowerCase().replace(/[-\s]+/g, ' ');
  const link = value('destinationUrl', limits.destinationUrl).replace(/^<|>$/g, '');
  return {
    company: value('company', limits.company),
    title: value('title', limits.title),
    location: value('location', limits.location),
    jobType: jobTypes.find((item) => item.toLowerCase().replace('-', ' ') === type) ?? '',
    deadline: normalizeDeadline(value('deadline', 30)),
    destinationUrl: applicationUrl(link) ?? '',
  };
}
