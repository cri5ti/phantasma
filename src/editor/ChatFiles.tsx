// Files attached to a chat message: chips (a picture's thumbnail, or a text file's name and size) that open a preview,
// and the preview of a text file. Used by the composer (removable, before sending) and by sent messages (in history).
import * as L from 'lucide-react';
import React, { useEffect } from 'react';
import { imageUrl } from '../core/plan';

export type ChatFileLike = { k: 'image'; src: string; name: string } | { k: 'text'; name: string; text: string; cut?: boolean };

const size = (n: number) => (n < 1000 ? `${n} chars` : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k chars`);

export const FileChips: React.FC<{ files: ChatFileLike[]; onOpen: (f: ChatFileLike) => void; onRemove?: (i: number) => void }> = ({ files, onOpen, onRemove }) =>
  files.length ? (
    <div className="cf-chips">
      {files.map((f, i) => (
        <span key={i} className={`cf-chip ${f.k}`} onClick={() => onOpen(f)} title={f.k === 'image' ? `${f.name} — click to view it` : `${f.name} · ${size(f.text.length)}${f.cut ? ' (cut)' : ''} — click to read it`}>
          {f.k === 'image' ? <img src={imageUrl(f.src)} alt="" draggable={false} /> : <L.FileText />}
          <span className="nm">{f.name}</span>
          {f.k === 'text' ? <span className="sz">{size(f.text.length)}</span> : null}
          {onRemove ? <button onClick={(e) => { e.stopPropagation(); onRemove(i); }} title="remove from this message"><L.X /></button> : null}
        </span>
      ))}
    </div>
  ) : null;

/** a text file, full screen: its words as they go to the model (Esc or a click outside closes it) */
export const TextPreview: React.FC<{ file: { name: string; text: string; cut?: boolean }; onClose: () => void }> = ({ file, onClose }) => {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="cf-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cf-text">
        <div className="cf-text-h">
          <L.FileText /> <b>{file.name}</b> <span className="dim">{size(file.text.length)}{file.cut ? ' · cut: only this much goes along' : ''}</span>
          <span className="grow" />
          <button onClick={() => { void navigator.clipboard.writeText(file.text); }} title="copy the text"><L.Copy /></button>
          <button onClick={onClose} title="close (Esc)"><L.X /></button>
        </div>
        <pre className="selectable">{file.text}</pre>
      </div>
    </div>
  );
};
