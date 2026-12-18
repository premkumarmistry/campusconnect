export const pdfLimit = 5 * 1024 * 1024;

export async function readPdfText(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > pdfLimit ||
      !new TextDecoder().decode(bytes.subarray(0, 8)).startsWith('%PDF-')) {
    throw new Error('Choose a PDF up to 5 MB.');
  }
  const { extractText, getDocumentProxy } = await import('unpdf');
  const document = await getDocumentProxy(bytes, { useSystemFonts: false, useWorkerFetch: false });
  try {
    if (document.numPages > 12) throw new Error('Choose a PDF with up to 12 pages.');
    const { text } = await extractText(document, { mergePages: true });
    const clean = text.replace(/\u0000/g, '').trim();
    if (!clean) throw new Error('No selectable text was found. Paste the text or use a text-based PDF.');
    return { text: clean, pages: document.numPages };
  } finally {
    await document.loadingTask.destroy();
  }
}

export async function readLocalPdf(file: File) {
  if (!/\.pdf$/i.test(file.name) || file.size > pdfLimit) throw new Error('Choose a PDF up to 5 MB.');
  return readPdfText(new Uint8Array(await file.arrayBuffer()));
}

const sections = {
  'Professional summary': /^(?:professional\s+summary|summary|objective|profile)\s*:?$/im,
  Education: /^(?:education|academic background|qualifications)\s*:?$/im,
  'Technical skills': /^(?:technical\s+skills|skills|skills and tools|technologies)\s*:?$/im,
  Projects: /^(?:projects|academic projects|selected projects)\s*:?$/im,
  Experience: /^(?:professional\s+experience|experience|work experience|internships?)\s*:?$/im,
  Certifications: /^(?:certifications|courses|credentials)\s*:?$/im,
};

export function assessResume(text: string, requirements: string[] = []) {
  const headings = Object.entries(sections).map(([title, pattern]) => ({ title, present: pattern.test(text) }));
  const weak = text.split(/\r?\n/).map(line => line.trim()).filter(line =>
    /^(?:[-•*]\s*)?(?:worked on|responsible for|helped with|involved in)\b/i.test(line)).slice(0, 4);
  const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
  const content = normalize(text);
  const tokens = requirements.map(skill => {
    const escaped = normalize(skill).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { skill, mentioned: Boolean(escaped && new RegExp(`(?:^|[^a-z0-9+#])${escaped}(?:$|[^a-z0-9+#])`).test(content)) };
  });
  return { headings, weak, tokens, longLines: text.split(/\r?\n/).filter(line => line.length > 160).length };
}
