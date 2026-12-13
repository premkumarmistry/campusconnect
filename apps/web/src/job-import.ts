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

export function extractJobFields(source: string) {
  const labels = new Map<string, string>();
  for (const line of source.split(/\r?\n/)) {
    const stripped = line.trim().replace(/^[^\p{L}\p{N}*_~]+/u, '')
      .replace(/^([*_~]+)(.+)\1$/, '$2').replace(/^[*_~]+\s*/, '');
    const match = stripped.match(/^([a-z][a-z\s]{0,35})[*_~]*\s*(?::|：|\s[-–—]\s)\s*(.+)$/i);
    if (!match) continue;
    const label = match[1].trim().toLowerCase().replace(/\s+/g, ' ');
    const value = match[2].trim().replace(/^([*_~]+)(.+)\1$/, '$2').replace(/^[*_~]+\s+/, '').trim();
    if (value && !labels.has(label)) labels.set(label, value);
  }
  const value = (key: keyof typeof labelAliases, max: number) =>
    labelAliases[key].map((label) => labels.get(label)).find((candidate) => candidate && candidate.length <= max) ?? '';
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
