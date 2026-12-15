export interface Job {
  token: string;
  company: string;
  title: string;
  type: string;
  location: string;
  branches: string[];
  batch?: number;
  minimumCgpa?: number;
  deadlineAt?: string;
  publishedAt: string;
  description: string;
  applicationEnabled?: boolean;
  closed?: boolean;
  eligibleCampus?: string;
  eligibleCampuses?: string[];
}

export const jobs: Job[] = [
  {
    token: 'mR4s8WqZaP3',
    company: 'Harborline Systems',
    title: 'Graduate Software Engineer',
    type: 'Full-time',
    location: 'Pune · Hybrid',
    branches: ['CSE', 'IT', 'AI/ML'],
    batch: 2027,
    minimumCgpa: 7.5,
    deadlineAt: '2027-01-20T23:59:00+05:30',
    publishedAt: '2026-12-12T09:00:00+05:30',
    description: 'Build and maintain backend services with an engineering team. The role includes writing tests, reviewing changes, and investigating production issues with a mentor.',
  },
  {
    token: 'bT9c2LgYvS8',
    company: 'Fernfield Analytics',
    title: 'Data Analyst Intern',
    type: 'Internship',
    location: 'Bengaluru · On-site',
    branches: ['CSE', 'IT', 'ECE'],
    batch: 2027,
    deadlineAt: '2027-01-16T18:00:00+05:30',
    publishedAt: '2026-12-11T09:00:00+05:30',
    description: 'Clean datasets, write SQL queries, and help maintain dashboards used by the operations team. Coursework in statistics or data visualization is helpful.',
  },
  {
    token: 'gN6h7JmXkA5',
    company: 'Copper Vale Devices',
    title: 'Embedded Systems Apprentice',
    type: 'Apprenticeship',
    location: 'Chennai · On-site',
    branches: ['ECE', 'EEE'],
    batch: 2026,
    minimumCgpa: 7,
    deadlineAt: '2027-01-24T17:00:00+05:30',
    publishedAt: '2026-12-10T09:00:00+05:30',
    description: 'Support hardware bring-up, document lab results, and help test firmware on prototype devices. Familiarity with C and basic electronics is helpful.',
  },
];

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

export function formatDeadline(value: string) {
  return dateFormat.format(new Date(value));
}
