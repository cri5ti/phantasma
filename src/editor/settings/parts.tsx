// Small parts shared by the Settings pages.
import * as L from 'lucide-react';
import React, { useState } from 'react';

export const Copy: React.FC<{ text: string; label?: string }> = ({ text, label }) => {
  const [done, setDone] = useState(false);
  return (
    <button className="set-copy" title="copy" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); }}>
      {done ? <L.Check /> : <L.Copy />}{label ? <span>{label}</span> : null}
    </button>
  );
};
export const Code: React.FC<{ text: string }> = ({ text }) => <div className="set-code"><pre>{text}</pre><Copy text={text} /></div>;
export const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };

