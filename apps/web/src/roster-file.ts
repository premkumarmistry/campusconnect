export type RosterEntry = { email: string; name: string; branch: string; batch: number;
  campus?: string; school?: string; program?: string; semester?: string };
export const maxRosterRows = 300;
const normalizeHeader = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const headers = {
  email: ['email', 'studentemail', 'emailaddress', 'institutionalemail'],
  name: ['name', 'fullname', 'studentname'],
  branch: ['branch', 'department', 'specialization'],
  batch: ['batch', 'graduationyear', 'passingyear', 'yearofgraduation'],
  campus: ['campus', 'centre', 'campusid'],
  school: ['school', 'schoolid'],
  program: ['programme', 'program', 'degree', 'programmeid'],
  semester: ['semester', 'currentsemester'],
};

export function validateRosterRows(rows: unknown[][]) {
  const [heading = [], ...data] = rows;
  const columns = Object.fromEntries(Object.entries(headers).map(([field, aliases]) => [
    field, heading.findIndex(value => aliases.includes(normalizeHeader(value))),
  ]));
  if (['email', 'branch', 'batch'].some(field => columns[field] < 0)) {
    throw new Error('Include Email, Branch and Batch (graduation year) headers. Name is optional.');
  }
  const entries: RosterEntry[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  data.forEach((cells, index) => {
    if (!cells.some(cell => String(cell ?? '').trim())) return;
    total++;
    const value = (field: string) => String(cells[columns[field]] ?? '').trim();
    const email = value('email').toLowerCase();
    const name = value('name');
    const branch = value('branch');
    const batch = Number(value('batch'));
    let issue = '';
    if (!/^[^@/\s]+@[^@/\s]+\.[^@/\s]+$/.test(email) || email.length > 254) issue = 'Invalid email';
    else if (!branch || branch.length > 80) issue = 'Enter a branch up to 80 characters';
    else if (!/^\d{4}$/.test(value('batch')) || batch < 2000 || batch > 2100) issue = 'Enter a four-digit graduation year';
    else if (name.length > 100) issue = 'Name must be at most 100 characters';
    else if (seen.has(email)) issue = 'Duplicate email in this file';
    if (issue) errors.push(`Row ${index + 2}: ${issue}.`);
    else {
      const academic = Object.fromEntries(['campus', 'school', 'program', 'semester'].flatMap(field => {
        const fieldValue = value(field);
        return fieldValue ? [[field, fieldValue.slice(0, 120)]] : [];
      }));
      entries.push({ email, name, branch, batch, ...academic });
      seen.add(email);
    }
  });
  if (total > maxRosterRows) throw new Error(`Import up to ${maxRosterRows} students per file.`);
  if (!total) throw new Error('The file has no student rows.');
  return { entries, errors };
}

export async function parseRosterFile(file: File) {
  if (!/\.(xlsx|csv)$/i.test(file.name) || file.size > 2 * 1024 * 1024) {
    throw new Error('Choose a CSV or Excel (.xlsx) file up to 2 MB.');
  }
  let rows: unknown[][];
  if (/\.csv$/i.test(file.name)) {
    const { parse } = await import('csv-parse/browser/esm/sync');
    rows = parse(await file.text(), { bom: true, relax_column_count: true, skip_empty_lines: false });
  } else {
    const { readSheet } = await import('read-excel-file/browser');
    rows = await readSheet(file);
  }
  return validateRosterRows(rows);
}
