import { useEffect, useState } from 'react';
import { FirebaseError } from 'firebase/app';
import { Bytes, deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore/lite';
import type { Identity } from './firebase';

const attachments = {
  photo: { title: 'Profile photo', types: ['image/jpeg', 'image/png', 'image/webp'], limit: 256 * 1024,
    hint: 'JPG, PNG or WebP · photos are resized automatically' },
  resume: { title: 'Resume', types: ['application/pdf'], limit: 750 * 1024, hint: 'PDF · up to 750 KB' },
};
export type AttachmentKind = keyof typeof attachments;
const extensions = new Map([['application/pdf', 'pdf'], ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);

export function attachmentBlob(file: { contentType?: unknown; content?: unknown }, kind: AttachmentKind) {
  if (typeof file.contentType !== 'string' || !attachments[kind].types.includes(file.contentType) ||
    !(file.content instanceof Bytes)) return undefined;
  return new Blob([new Uint8Array(file.content.toUint8Array())], { type: file.contentType });
}

class FileInputError extends Error {}

async function preparePhoto(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new FileInputError('This photo couldn’t be opened. Export it as JPG, PNG, or WebP and try again.');
    }
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new FileInputError('Your browser couldn’t resize this photo. Try a current browser.');
    for (const size of [1024, 768, 512]) {
      const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', .84));
      if (blob && blob.type === 'image/jpeg' && blob.size <= attachments.photo.limit) return blob;
    }
    throw new FileInputError('This photo couldn’t be made small enough. Try a smaller photo.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Attachment({ identity, uid, kind, canEdit, onChange }: {
  identity: Identity; uid: string; kind: AttachmentKind; canEdit: boolean;
  onChange?: (kind: AttachmentKind, uploaded: boolean, file?: Blob) => void;
}) {
  const spec = attachments[kind];
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [preview, setPreview] = useState<Blob>();
  const [pending, setPending] = useState<Blob>();
  const [previewUrl, setPreviewUrl] = useState<string>();
  const reference = doc(identity.db, 'students', uid, 'attachments', kind);

  useEffect(() => { if (!canEdit) setPending(undefined); }, [canEdit]);
  const shownFile = (canEdit ? pending : undefined) ?? preview;
  useEffect(() => {
    if (!shownFile) {
      setPreviewUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(shownFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [shownFile]);

  async function perform(action: () => Promise<string>) {
    setBusy(true);
    setFeedback(undefined);
    try {
      setFeedback({ text: await action() });
    } catch (error) {
      const text = error instanceof FileInputError ? error.message
        : error instanceof FirebaseError && error.code === 'permission-denied'
          ? 'Your account doesn’t have permission for this file. Contact the placement cell.'
          : 'Could not complete the file request. Check your connection and try again.';
      setFeedback({ text, error: true });
    } finally {
      setBusy(false);
    }
  }

  function selectFile(file: File) {
    setPending(undefined);
    if (file.size === 0 || (kind === 'resume' && (file.type !== 'application/pdf' || file.size > spec.limit))
      || (kind === 'photo' && file.size > 25 * 1024 * 1024)) {
      setFeedback({ text: kind === 'photo' ? 'Select a photo up to 25 MB.' : 'Select a PDF up to 750 KB.', error: true });
      return;
    }
    void perform(async () => {
      const prepared = kind === 'photo' ? await preparePhoto(file) : file;
      const buffer = await prepared.arrayBuffer();
      if (kind === 'resume' && !new TextDecoder().decode(buffer.slice(0, 5)).startsWith('%PDF-')) {
        throw new FileInputError('This file isn’t a valid PDF. Export your resume as PDF and try again.');
      }
      setPending(prepared);
      return 'Review your file, then confirm the upload.';
    });
  }

  async function viewSaved() {
    const file = (await getDoc(reference)).data();
    if (!file) return 'No file has been uploaded.';
    const blob = attachmentBlob(file, kind);
    if (!blob) throw new Error('Invalid file');
    setPreview(blob);
    return `${spec.title} loaded.`;
  }

  return <div className="profile-attachment">
    <div><h3>{spec.title}</h3>{canEdit && <p className="metadata">{spec.hint}</p>}</div>
    {previewUrl && shownFile && <section className="attachment-preview" aria-label={pending ? 'Before upload preview' : 'Saved file preview'}>
      {kind === 'photo' ? <img className="attachment-photo" src={previewUrl} alt="Student profile photo preview" />
        : <object className="attachment-pdf" data={previewUrl} type="application/pdf" aria-label="Resume PDF preview">
          <p>Your browser does not show PDFs inline. <a href={previewUrl} target="_blank" rel="noreferrer">Open PDF</a></p>
        </object>}
      {!pending && <div className="account-actions">
        <a className="secondary" href={previewUrl} download={`campusconnect-${kind}.${extensions.get(shownFile.type)}`}>Download</a>
        <button className="text-button" type="button" onClick={() => setPreview(undefined)}>Close preview</button>
      </div>}
    </section>}
    {canEdit && <label className="attachment-upload">Choose {kind}
      <input type="file" accept={kind === 'photo' ? 'image/*' : spec.types.join(',')} disabled={busy} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) selectFile(file);
      }} />
    </label>}
    <div className="account-actions">
      {pending ? <>
        <button className="primary" type="button" disabled={busy} onClick={() => void perform(async () => {
          const bytes = new Uint8Array(await pending.arrayBuffer());
          await setDoc(reference, { contentType: pending.type, content: Bytes.fromUint8Array(bytes) });
          setPreview(pending);
          setPending(undefined);
          if (identity.auth.currentUser?.uid === uid) onChange?.(kind, true, pending);
          return `${spec.title} saved.`;
        })}>Confirm upload</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => { setPending(undefined); setFeedback(undefined); }}>Cancel upload</button>
      </> : <button className="secondary" type="button" disabled={busy} onClick={() => void perform(viewSaved)}>
        {kind === 'photo' ? 'View photo' : 'View resume'}
      </button>
      }
      {canEdit && !pending && <button className="text-button" type="button" disabled={busy} onClick={() => {
        if (window.confirm(`Remove your saved ${kind}?`)) void perform(async () => {
          await deleteDoc(reference);
          if (identity.auth.currentUser?.uid === uid) onChange?.(kind, false);
          setPreview(undefined);
          return `${spec.title} removed.`;
        });
      }}>Remove {kind}</button>}
    </div>
    {busy && <p role="status">Working…</p>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </div>;
}

export function ProfileAttachments({ identity, uid, canEdit = false, onChange }: {
  identity: Identity; uid: string; canEdit?: boolean; onChange?: (kind: AttachmentKind, uploaded: boolean, file?: Blob) => void;
}) {
  return <div className="profile-attachments">
    <Attachment identity={identity} uid={uid} kind="photo" canEdit={canEdit} onChange={onChange} />
    <Attachment identity={identity} uid={uid} kind="resume" canEdit={canEdit} onChange={onChange} />
  </div>;
}
