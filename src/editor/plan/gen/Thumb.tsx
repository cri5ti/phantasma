// A generation's result, small: its first picture / clip (resting), else an icon for what it is or how it went.
import * as L from 'lucide-react';
import React, { useState } from 'react';
import type { GenRow } from '../../../core/gen';
import { imageUrl, isVideoSrc } from '../../../core/plan';

const ICON = { text: L.Type, image: L.Image, video: L.Film, audio: L.AudioLines };

export const Thumb: React.FC<{ g: GenRow; /** open the file */ onOpen?: (path: string) => void }> = ({ g, onOpen }) => {
  const files = g.outputs.flatMap((o) => (o.path ? [o.path] : []));
  const path = files[0];
  const [gone, setGone] = useState('');
  const Icon = g.status === 'error' ? L.TriangleAlert : g.status === 'cancelled' ? L.Ban : ICON[g.what] ?? L.Sparkles;
  const missing = !!path && gone === path;
  const body = !path || missing ? (missing ? <L.ImageOff /> : <Icon />) : isVideoSrc(path)
    ? <><video src={`${imageUrl(path)}#t=0.001`} muted playsInline preload="metadata" onError={() => setGone(path)} /><L.Play className="gt-play" /></>
    : <img src={imageUrl(path)} alt="" loading="lazy" draggable={false} onError={() => setGone(path)} />;
  const more = files.length > 1 ? <i>+{files.length - 1}</i> : null;
  if (!onOpen || !path || missing) return <span className={`gt ${g.status}`}>{body}{more}</span>;
  return (
    <button className={`gt ${g.status}`} title={isVideoSrc(path) ? 'play it' : 'look at it'} onClick={(e) => { e.stopPropagation(); onOpen(path); }}>
      {body}{more}
    </button>
  );
};
