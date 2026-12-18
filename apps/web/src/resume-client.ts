import { getFunctions, httpsCallable } from 'firebase/functions';
import type { Identity } from './firebase';

export async function careerCall<T>(identity: Identity, action: string, data = {}) {
  const functions = getFunctions(identity.auth.app, import.meta.env.VITE_CAREER_FUNCTION_REGION || 'us-central1');
  return (await httpsCallable<object, T>(functions, 'careerBank', { timeout: 125000 })({ ...data, action })).data;
}

export async function encodeDocument(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 16384)));
  }
  return { filename: file.name, content: btoa(chunks.join('')) };
}

export async function encodePdf(file: File | FormDataEntryValue | null) {
  if (!(file instanceof File) || !/\.pdf$/i.test(file.name) || file.size > 5 * 1024 * 1024 ||
    !(await file.slice(0, 8).text()).startsWith('%PDF-')) throw new Error('Choose a PDF no larger than 5 MB.');
  return encodeDocument(file);
}
