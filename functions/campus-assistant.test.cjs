const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const context = { exports: {}, require: name => name === 'firebase-functions/v2/https' ? { onCall: (_, fn) => fn }
  : name === './academic-data.cjs' ? require(name) : {} };
runInNewContext(readFileSync(require.resolve('./campus-assistant.cjs'), 'utf8'), context);
const { compareCgpa, eligibility, queryFilters, skillCoverage } = context.exports;

test('eligibility enforces campus, batch and IST deadline independently', () => {
  const post = { applicationEnabled: true, eligibleCampuses: ['Pune'], eligibleYear: '2028', deadline: '2027-01-12' };
  const before = Date.parse('2027-01-12T18:29:59Z');
  assert.equal(eligibility(post, { campus: 'Pune', batch: 2028 }, before).status, 'Meets portal eligibility');
  assert.equal(eligibility(post, { campus: 'Thane', batch: 2027 }, before).reasons.length, 2);
  assert.equal(eligibility(post, {}, before).status, 'Needs review');
  assert.equal(eligibility(post, { campus: 'Pune', batch: 2028 }, before + 1000).status, 'Not eligible');
});

test('natural language filters preserve strict minimums and named skill intersection', () => {
  const filter = queryFilters('Find CSE students with Python and SQL skills');
  assert.equal(filter.department, 'cse');
  assert.equal(filter.skills.join(','), 'python,sql');
  const cgpa = queryFilters('Show 2027 graduates with CGPA above 8.5');
  assert.equal(cgpa.batch, 2027);
  assert.equal(compareCgpa(8.5, cgpa.cgpa), false);
  assert.equal(compareCgpa(8.6, cgpa.cgpa), true);
  assert.equal(compareCgpa(null, cgpa.cgpa), false);
  assert.equal(queryFilters('Show internships closing within seven days').days, 7);
  assert.equal(queryFilters('Which students have not uploaded their resumes?').missingResume, true);
});

test('skill coverage uses labeled requirements and distinguishes missing data', () => {
  assert.equal(skillCoverage('We use Python', ['Python']), null);
  assert.equal(skillCoverage('Required skills: Python, SQL', []), null);
  const coverage = skillCoverage('Required skills: Python, SQL, Java', ['PYTHON', 'SQL']);
  assert.equal(coverage.percent, 67);
  assert.equal(coverage.missing.join(','), 'java');
});
