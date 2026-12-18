import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { getDocumentProxy } from 'unpdf';

type Pdf = Awaited<ReturnType<typeof getDocumentProxy>>;
type Point = { x: number; y: number };
export const tools = ['select', 'pen', 'highlight', 'underline', 'strike', 'circle', 'rectangle', 'arrow', 'text', 'pin', 'tick', 'cross', 'eraser'] as const;
export type Tool = typeof tools[number];
export type Mark = { id: string; type: Exclude<Tool, 'select' | 'eraser'>; page: number; points: Point[]; color: string;
  width: number; text: string; category: string; priority: string };
export type ResumeFile = { content: string; filename: string; mime?: string };
export const palette = ['#cf253a', '#ffd637', '#16804c', '#2859bb', '#222222'];
export const bytesFrom = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0));

function paint(ctx: CanvasRenderingContext2D, mark: Mark, width: number, height: number, number: number, selected: boolean) {
  const points = mark.points.map(({ x, y }) => ({ x: x * width, y: y * height }));
  const start = points[0];
  const end = points.at(-1) || start;
  const dx = end.x - start.x, dy = end.y - start.y;
  const unit = Math.max(0.6, width / 650);
  ctx.save();
  ctx.strokeStyle = mark.color; ctx.fillStyle = mark.color;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = unit * mark.width;
  ctx.beginPath();
  const line = (a: Point, b: Point) => { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); };
  if (mark.type === 'highlight') {
    ctx.globalAlpha = .33;
    ctx.fillRect(Math.min(start.x, end.x), Math.min(start.y, end.y), Math.max(Math.abs(dx), 8 * unit), Math.max(Math.abs(dy), 10 * unit));
  } else if (mark.type === 'pen') {
    ctx.moveTo(start.x, start.y);
    for (const point of points) ctx.lineTo(point.x, point.y);
  } else if (mark.type === 'rectangle') ctx.rect(start.x, start.y, dx, dy);
  else if (mark.type === 'circle') ctx.ellipse(start.x + dx / 2, start.y + dy / 2, Math.max(1, Math.abs(dx / 2)),
    Math.max(1, Math.abs(dy / 2)), 0, 0, Math.PI * 2);
  else if (mark.type === 'arrow') {
    line(start, end);
    const angle = Math.atan2(dy, dx);
    for (const direction of [-1, 1]) line(end, { x: end.x - Math.cos(angle + direction * .52) * 13 * unit,
      y: end.y - Math.sin(angle + direction * .52) * 13 * unit });
  } else if (mark.type === 'underline' || mark.type === 'strike') {
    const y = mark.type === 'underline' ? Math.max(start.y, end.y) : (start.y + end.y) / 2;
    line({ x: start.x, y }, { x: end.x, y });
  } else if (mark.type === 'pin') {
    ctx.arc(start.x, start.y, 10 * unit, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `bold ${11 * unit}px sans-serif`; ctx.fillText(String(number), start.x, start.y);
  } else {
    ctx.font = `bold ${(mark.type === 'text' ? 17 : 23) * unit}px sans-serif`;
    ctx.fillText(mark.type === 'tick' ? '✓' : mark.type === 'cross' ? '×' : mark.text, start.x, start.y, width - start.x);
  }
  ctx.stroke();
  if (selected) { ctx.globalAlpha = 1; ctx.strokeStyle = '#2864c4'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
    ctx.strokeRect(Math.min(...points.map(p => p.x)) - 11, Math.min(...points.map(p => p.y)) - 11,
      Math.max(...points.map(p => p.x)) - Math.min(...points.map(p => p.x)) + 22,
      Math.max(...points.map(p => p.y)) - Math.min(...points.map(p => p.y)) + 22); }
  ctx.restore();
}

export function ResumePdf({ file, marks = [], tool = 'select', color = palette[0], stroke = 2, editable = false,
  selected, select, commit, remove }: {
  file: ResumeFile; marks?: Mark[]; tool?: Tool; color?: string; stroke?: number; editable?: boolean;
  selected?: string; select?: (id?: string) => void; commit?: (mark: Mark) => void; remove?: (id: string) => void;
}) {
  const [document, setDocument] = useState<Pdf>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState<'width' | 'page'>('width');
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [area, setArea] = useState(640);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Mark>();
  const [moving, setMoving] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const pdfCanvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<{ mark: Mark; start: Point; move: boolean; next?: Mark }>(null);
  useEffect(() => {
    let active = true;
    let pdf: Pdf | undefined;
    setPage(1); setDocument(undefined); setError('');
    void import('unpdf').then(api => api.getDocumentProxy(bytesFrom(file.content),
      { useSystemFonts: false, useWorkerFetch: false })).then(result => {
      pdf = result;
      if (active) setDocument(result);
      else void result.loadingTask.destroy();
    }).catch(() => { if (active) setError('This PDF could not be opened.'); });
    return () => { active = false; if (pdf) void pdf.loadingTask.destroy(); };
  }, [file]);
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(entries => setArea(Math.max(1, entries[0].contentRect.width - 24)));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const mark = marks.find(item => item.id === selected);
    if (!mark) return;
    setPage(mark.page);
  }, [selected]);
  useEffect(() => {
    const mark = marks.find(item => item.id === selected && item.page === page);
    const p = mark?.points[0];
    if (p && frame.current) {
      frame.current.scrollTo({ top: p.y * size.height - frame.current.clientHeight / 2,
        left: p.x * size.width - frame.current.clientWidth / 2 });
    }
  }, [selected, page, size]);
  useEffect(() => {
    if (!document || !pdfCanvas.current) return;
    let active = true;
    let cancel: (() => void) | undefined;
    const canvas = pdfCanvas.current;
    void document.getPage(page).then(pdfPage => {
      if (!active) return;
      const actual = pdfPage.getViewport({ scale: 1 });
      const scale = zoom * Math.min(area / actual.width, fit === 'page' ? window.innerHeight * .69 / actual.height : Infinity);
      const view = pdfPage.getViewport({ scale });
      const pixels = Math.min(window.devicePixelRatio || 1, 2, 3072 / Math.max(view.width, view.height));
      const context = canvas.getContext('2d');
      if (!context) return;
      canvas.width = Math.max(1, Math.round(view.width * pixels));
      canvas.height = Math.max(1, Math.round(view.height * pixels));
      setSize({ width: view.width, height: view.height });
      const task = pdfPage.render({ canvas, canvasContext: context, viewport: view, transform: [pixels, 0, 0, pixels, 0, 0] });
      cancel = () => task.cancel();
      return task.promise;
    }).catch(() => { if (active) setError('This PDF page could not be rendered.'); });
    return () => { active = false; cancel?.(); };
  }, [document, page, zoom, fit, area]);
  useEffect(() => {
    const ctx = overlay.current?.getContext('2d');
    if (!ctx || !overlay.current) return;
    const width = overlay.current.width, height = overlay.current.height;
    ctx.clearRect(0, 0, width, height);
    let number = 0;
    for (const mark of marks) {
      if (mark.type === 'pin') number++;
      if (mark.page === page && mark.id !== draft?.id) paint(ctx, mark, width, height, number, selected === mark.id);
    }
    if (draft) paint(ctx, draft, width, height, number + 1, moving);
  }, [marks, page, size, draft, selected, moving]);
  function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const unit = (n: number) => Math.min(1, Math.max(0, n));
    return { x: unit((event.clientX - rect.left) / rect.width), y: unit((event.clientY - rect.top) / rect.height) };
  }
  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (!document || event.button !== 0) return;
    const p = point(event);
    const hit = [...marks].reverse().find(mark => mark.page === page && ['x', 'y'].every(axis => {
      const key = axis as keyof Point;
      const coords = mark.points.map(entry => entry[key]);
      return p[key] >= Math.min(...coords) - .025 && p[key] <= Math.max(...coords) + .025;
    }));
    if (!editable || tool === 'select' || tool === 'eraser') {
      if (editable && tool === 'eraser' && hit) { remove?.(hit.id); return; }
      select?.(hit?.id);
      if (!editable || !hit) return;
      gesture.current = { mark: hit, start: p, move: true }; setMoving(true);
    } else {
      const mark: Mark = { id: crypto.randomUUID(), type: tool, page, points: [p],
        color, width: stroke, text: '', category: 'General suggestion', priority: 'Recommended improvement' };
      gesture.current = { mark, start: p, move: false }; setDraft(mark);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    const current = gesture.current;
    if (!current) return;
    const p = point(event);
    if (current.move) {
      const limit = (value: number) => Math.max(0, Math.min(1, value));
      current.next = { ...current.mark, points: current.mark.points.map(({ x, y }) =>
        ({ x: limit(x + p.x - current.start.x), y: limit(y + p.y - current.start.y) })) };
    } else {
      const marks = current.mark.points;
      if (current.mark.type === 'pen' && marks.length < 256) marks.push(p);
      else if (current.mark.type !== 'pen') marks[1] = p;
      current.next = { ...current.mark, points: [...marks] };
    }
    setDraft(current.next);
  }
  function finish() {
    const current = gesture.current;
    if (!current) return;
    const mark = current.next || (!current.move ? current.mark : undefined);
    if (mark) { commit?.(mark); select?.(mark.id); }
    gesture.current = null; setDraft(undefined); setMoving(false);
  }
  async function findText() {
    const term = query.trim().toLowerCase();
    if (!term || !document) return;
    setSearch('Searching…');
    try {
      for (let offset = 1; offset <= document.numPages; offset++) {
        const number = (page + offset - 1) % document.numPages + 1;
        const content = await (await document.getPage(number)).getTextContent();
        if (content.items.map(item => 'str' in item ? item.str : '').join(' ').toLowerCase().includes(term)) {
          setPage(number); setSearch(`Match on page ${number}`); return;
        }
      }
      setSearch('Text not found');
    } catch { setSearch('Search unavailable'); }
  }
  return <div className="resume-pdf" ref={stage}>
    <div className="resume-controls">
      <button type="button" className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} / {document?.numPages || '—'}</span>
      <button type="button" className="secondary" disabled={!document || page >= document.numPages} onClick={() => setPage(page + 1)}>Next</button>
      <button type="button" className="secondary" aria-label="Zoom out" onClick={() => setZoom(Math.max(.5, zoom - .15))}>−</button>
      <button type="button" className="secondary" aria-label="Zoom in" onClick={() => setZoom(Math.min(2.5, zoom + .15))}>+</button>
      <select aria-label="Fit PDF" value={fit} onChange={event => { setFit(event.target.value as typeof fit); setZoom(1); }}>
        <option value="width">Fit width</option><option value="page">Fit page</option>
      </select>
      <button type="button" className="secondary" onClick={() => {
        if (window.document.fullscreenElement) void window.document.exitFullscreen().catch(() => {});
        else if (stage.current?.requestFullscreen) void stage.current.requestFullscreen().catch(() => setSearch('Full screen unavailable'));
      }}>Full screen</button>
      <input type="search" aria-label="Find in PDF" placeholder="Find in PDF" value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" className="secondary" onClick={() => void findText()}>Find next</button>
      <span role="status">{search}</span>
    </div>
    {!document && !error && <p role="status">Loading PDF…</p>}{error && <p role="alert">{error}</p>}
    <div className="resume-pdf-scroll" ref={frame}>
      <div className="resume-paper" style={{ width: size.width, height: size.height }} hidden={!document}>
        <canvas ref={pdfCanvas} aria-label={`Resume page ${page}`} />
        <canvas ref={overlay} width={Math.round(size.width)} height={Math.round(size.height)}
          className={editable && tool !== 'select' ? 'resume-mark-layer resume-mark-layer--edit' : 'resume-mark-layer'} aria-label="Resume annotations"
          onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={() => { gesture.current = null; setDraft(undefined); setMoving(false); }} />
      </div>
    </div>
  </div>;
}
