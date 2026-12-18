const assert = require('node:assert/strict');
const { test } = require('node:test');

async function parser() {
  return import('../apps/web/src/job-import.ts');
}
async function pdfTools() {
  return import('../apps/web/src/pdf-text.ts');
}

function samplePdf() {
  const stream = 'BT /F1 12 Tf 50 700 Td (Company: Example Labs) Tj 0 -16 Td (Role: Developer) Tj 0 -16 Td (Required skills: Python, SQL) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let text = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const offset = text.length;
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

test('advertisement review does not fill conflicting labels or invalid deadlines', async () => {
  const { extractJobFields, reviewAdvertisement } = await parser();
  assert.equal(extractJobFields('*Company:* Example Labs\n*Role:* Developer\nLast Date: 17 December 2027').deadline, '2027-12-17');
  assert.equal(extractJobFields('Company: One\nEmployer: Two').company, '');
  assert.equal(extractJobFields('Deadline: 31/02/2027').deadline, '');
  assert.equal(extractJobFields('Apply: javascript:alert(1)').destinationUrl, '');
  assert.deepEqual(reviewAdvertisement('CTC: 7.5 LPA').find(row => row.field === 'Salary').values, ['7.5 LPA']);
  assert.equal(reviewAdvertisement('Stipend: INR 15,000 per month').find(row => row.field === 'Stipend').status, 'Explicit label');
  assert.equal(reviewAdvertisement('Role: Developer').find(row => row.field === 'Salary').status, 'Missing');
});

test('extracts a real PDF and distinguishes mentioned resume keywords', async () => {
  const { extractJobFields } = await parser();
  const { readPdfText, assessResume } = await pdfTools();
  const pdf = await readPdfText(samplePdf());
  assert.equal(pdf.pages, 1);
  assert.equal(extractJobFields(pdf.text).title, 'Developer');
  const result = assessResume('Summary\nSkills\nPython C++\nWorked on API', ['Python', 'C++', 'SQL']);
  assert.deepEqual(result.tokens.map(item => item.mentioned), [true, true, false]);
  assert.equal(result.weak.length, 1);
  await assert.rejects(readPdfText(new Uint8Array([8, 9, 10])));
});
