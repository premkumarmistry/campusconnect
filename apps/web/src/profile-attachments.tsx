import { BrandLoading } from './ui';
import { careerCall } from './resume-client';
import { useEffect, useRef, useState } from 'react';
import { FirebaseError } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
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

function Attachment({ identity, uid, kind, canEdit, onChange, focusUpload, autoPreview }: {
  identity: Identity; uid: string; kind: AttachmentKind; canEdit: boolean; focusUpload?: boolean; autoPreview?: boolean;
  onChange?: (kind: AttachmentKind, uploaded: boolean, file?: Blob) => void;
}) {
  const spec = attachments[kind];
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [saved, setSaved] = useState<Blob | null>();
  const [dragging, setDragging] = useState(false);
  const [pendingName, setPendingName] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Blob>();
  const [pending, setPending] = useState<Blob>();
  const [shareFailed, setShareFailed] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const reference = doc(identity.db, 'students', uid, 'attachments', kind);

  useEffect(() => { if (!canEdit) setPending(undefined); }, [canEdit]);
  useEffect(() => { if (focusUpload) fileInput.current?.focus(); }, [focusUpload]);
  useEffect(() => {
    let active = true;
    async function load() {
      if (autoPreview && kind === 'resume') {
        try {
          const functions = getFunctions(identity.auth.app, import.meta.env.VITE_CAREER_FUNCTION_REGION || 'us-central1');
          const { data } = await httpsCallable<object, { content: string }>(functions, 'careerBank', { timeout: 15000 })(
            { action: 'file', student: uid });
          const bytes = Uint8Array.from(atob(data.content), character => character.charCodeAt(0));
          return new Blob([bytes], { type: 'application/pdf' });
        } catch {
          // The original attachment remains available under its existing access rules.
        }
      }
      const snapshot = await getDoc(doc(identity.db, 'students', uid, 'attachments', kind));
      return attachmentBlob(snapshot.data() ?? {}, kind);
    }
    void load().then(file => {
      if (!active) return;
      setSaved(file ?? null);
      if (autoPreview) setPreview(file);
    }).catch(() => {
      if (active && autoPreview) setFeedback({ text: `Could not load the ${spec.title.toLowerCase()}.`, error: true });
    });
    return () => { active = false; };
  }, [identity, uid, kind, autoPreview, spec.title]);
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
    setPendingName(file.name);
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
    if (saved) { setPreview(saved); return `${spec.title} loaded.`; }
    const file = (await getDoc(reference)).data();
    if (!file) return 'No file has been uploaded.';
    const blob = attachmentBlob(file, kind);
    if (!blob) throw new Error('Invalid file');
    setSaved(blob);
    setPreview(blob);
    return `${spec.title} loaded.`;
  }

  return <div className="profile-attachment">
    <div className="attachment-heading"><span className="attachment-mark" aria-hidden="true">{kind === 'photo' ? '\u25a7' : 'PDF'}</span>
      <div><h3>{spec.title}</h3>{canEdit && <p className="metadata">{spec.hint}</p>}</div>
    </div>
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
    {saved && !pending && <p className="attachment-file-meta">Saved {kind} {'\u00b7'} {Math.ceil(saved.size / 1024)} KB</p>}
    {autoPreview && saved === undefined && !feedback && <BrandLoading busy compact label={`Loading ${spec.title.toLowerCase()}`} />}
    {autoPreview && saved === null && <p className="metadata">No {spec.title.toLowerCase()} has been uploaded.</p>}
    {canEdit && <label className="attachment-upload" data-disabled={busy} data-dragging={dragging}
      onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => {
        event.preventDefault(); setDragging(false);
        const file = event.dataTransfer.files[0];
        if (!busy && file) selectFile(file);
      }}>
      <strong>{saved ? `Replace ${kind}` : `Upload your ${kind}`}</strong>
      <span>Drop a file or browse files</span>
      <input ref={fileInput} aria-label={saved ? `Replace ${kind}` : `Upload ${kind}`} type="file" accept={kind === 'photo' ? 'image/*' : spec.types.join(',')} disabled={busy} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) selectFile(file);
      }} />
    </label>}
    {pending && <p className="attachment-file-meta">{pendingName}
      {kind === 'resume' && ' · Confirming shares your resume and Career Profile with authorized TNP reviewers.'}</p>}
    <div className="account-actions">
      {pending ? <>
        <button className="primary" type="button" disabled={busy} onClick={() => void perform(async () => {
          const bytes = new Uint8Array(await pending.arrayBuffer());
          await setDoc(reference, { contentType: pending.type, content: Bytes.fromUint8Array(bytes) });
          setSaved(pending);
          setPreview(pending);
          setPending(undefined);
          if (identity.auth.currentUser?.uid === uid) onChange?.(kind, true, pending);
          if (kind === 'resume' && import.meta.env.VITE_RESUME_BANK_ENABLED === 'true') {
            try {
              await careerCall(identity, 'shareLegacyResume');
              setShareFailed(false);
              return 'Resume saved and shared with TNP.';
            } catch {
              setShareFailed(true);
              throw new FileInputError('Resume saved. Retry sharing it with TNP.');
            }
          }
          return `${spec.title} saved.`;
        })}>{kind === 'resume' && import.meta.env.VITE_RESUME_BANK_ENABLED === 'true' ? 'Upload and share with TNP' : 'Confirm upload'}</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => { setPending(undefined); setFeedback(undefined); }}>Cancel upload</button>
      </> : saved !== null && <button className="secondary" type="button" disabled={busy} onClick={() => void perform(viewSaved)}>
        {kind === 'photo' ? 'View photo' : 'View resume'}
      </button>
      }
      {canEdit && kind === 'resume' && shareFailed && <button className="secondary" type="button" disabled={busy} onClick={() => void perform(async () => {
        await careerCall(identity, 'shareLegacyResume'); setShareFailed(false); return 'Resume shared with TNP.';
      })}>Retry sharing with TNP</button>}
      {canEdit && !pending && saved !== null && <button className="text-button" type="button" disabled={busy} onClick={() => {
        if (window.confirm(`Remove your saved ${kind}?`)) void perform(async () => {
          await deleteDoc(reference);
          if (identity.auth.currentUser?.uid === uid) onChange?.(kind, false);
          setSaved(null);
          setPreview(undefined);
          return `${spec.title} removed.`;
        });
      }}>Remove {kind}</button>}
    </div>
    <BrandLoading busy={busy} compact label="Working on your documents" />
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </div>;
}

export function ProfileAttachments({ identity, uid, canEdit = false, onChange, focusPhoto, autoPreview }: {
  identity: Identity; uid: string; canEdit?: boolean; focusPhoto?: boolean; autoPreview?: boolean;
  onChange?: (kind: AttachmentKind, uploaded: boolean, file?: Blob) => void;
}) {
  return <div className="profile-attachments">
    <Attachment identity={identity} uid={uid} kind="photo" focusUpload={focusPhoto} canEdit={canEdit} onChange={onChange} autoPreview={autoPreview} />
    <Attachment identity={identity} uid={uid} kind="resume" canEdit={canEdit} onChange={onChange} autoPreview={autoPreview} />
  </div>;
}
