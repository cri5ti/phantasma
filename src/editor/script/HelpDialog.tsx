// A small help dialog for the Script stage: the Fountain syntax this editor understands, the shortcuts, and a few scenes in
// different conventions that can be read, copied or inserted at the caret. Examples are drawn with the stage's own look
// (the same line classes as the editor), so the dialog changes with the Modern / Screenplay / Prose switch.
import * as L from 'lucide-react';
import React, { useState } from 'react';
import { classify, type Line } from '../../core/fountain';
import { nameColor, placeColor } from './look';

interface Example { name: string; blurb: string; text: string }

const EXAMPLES: Example[] = [
  {
    name: 'A scene',
    blurb: 'The classic screenplay shape: a heading, action, a character cue over its speech, a parenthetical, a transition.',
    text: `INT. LIGHTHOUSE KITCHEN - NIGHT

Rain on the window. MARA sits at a table covered with maps, a mug going cold beside her.

MARA
(not looking up)
You said the boat would be back by dark.

JONAS
(O.S.)
It was dark an hour ago.

He steps in, dripping, and puts a key on the maps.

CUT TO:`,
  },
  {
    name: 'Music video',
    blurb: 'Chapters are song sections, = lines are one-line beats, ~ lines are sung. Notes in [[double brackets]] are for you.',
    text: `# VERSE 1

= Mara alone in the house, everything in grey.

.THE EMPTY HOUSE

Dust in the light. A record spins with nothing on it.

~ I kept the door open all this time

[[match the lyric: slow push-in on the door, 0:32]]

# CHORUS

= The walls fall away; the same room, now a field at dusk.

EXT. WHEAT FIELD - DUSK

MARA runs. The camera cannot keep up.`,
  },
  {
    name: 'A treatment',
    blurb: 'Prose, no markup to learn: a "." forces a heading, "!" forces action, and nothing else is needed.',
    text: `# THE LONG ROAD

.OPENING

The film begins on a road that does not end. A car crosses it from left to right, very small.

!THE DRIVER does not speak for the first three minutes.

.THE MOTEL

Neon, a buzzing sign, a door left ajar. Inside, a second person we will not meet until the end.`,
  },
  {
    name: 'Dialogue conventions',
    blurb: 'Extensions after a name, a forced name, two people speaking at once (^), a title card, a page break and hidden text.',
    text: `> THE NIGHT SHIFT <

INT. CONTROL ROOM - CONTINUOUS

NORA (V.O.)
Every night the same forty screens.

@de Vries
Lowercase names need an @.

BEN
You heard me.

NORA ^
No, you heard me.

/* the line below is not in the script
Cut this speech if it runs long. */

===

> FADE OUT.`,
  },
];

const SYNTAX: [string, string][] = [
  ['# Title', 'a chapter, a song section, an act (## and ### nest)'],
  ['INT. PLACE - DAY', 'a scene heading; also EXT., EST., INT./EXT. A line starting with a dot (.PLACE) is a heading too'],
  ['NAME', 'a character cue: a line in capitals followed by their speech. @Name allows lowercase, NAME (V.O.) or (O.S.) adds an extension, NAME ^ speaks together with the one before'],
  ['(quietly)', 'a parenthetical inside speech'],
  ['plain text', 'action: what we see and hear. Start with ! to force it'],
  ['= a beat', 'a one-line synopsis of what happens'],
  ['~ a sung line', 'a lyric'],
  ['CUT TO:', 'a transition: capitals ending in TO:, or a line starting with >'],
  ['> TITLE <', 'centered text; in the storyboard a label shown in the middle of the picture while it lasts (a cue: hallway scene, he stands up)'],
  ['[[a note]]', 'a note to yourself, drawn in yellow'],
  ['/* hidden */', 'boneyard: text that stays in the file but out of the script'],
  ['===', 'a page break'],
];

const KEYS: [string, string][] = [
  ['/', 'at the start of a line: scene, character, chapter, beat, note, transition, title, action label, lyrics'],
  ['⌥⇧↑ / ⌥⇧↓', 'move the scene or chapter under the caret'],
  ['F2', 'rename the character or place under the caret everywhere'],
  ['double-click', 'INT / EXT or the time of day in a heading: change it; a name in the outline, Cast or Places: rename it'],
  ['⌥↵', 'a note card for the selected words, tied to them'],
  ['⌥L', 'tie the card chosen on the notes board to the selected words'],
  ['⌘F', 'find'],
  ['Tab', 'to the stage used before Script (and back)'],
  ['⌘Z / ⇧⌘Z', 'undo / redo'],
  ['pinch, ⌘ + wheel', 'zoom the text'],
];

/** one line of an example, with the marks the editor would give it */
function Row({ l, scene }: { l: Line; scene: string | null }) {
  const cuts: [number, number, string][] = [];
  const add = (r: [number, number] | undefined, cls: string) => { if (r && r[1] > r[0]) cuts.push([r[0], r[1], cls]); };
  if (l.kind === 'heading') { add(l.prefix, 'sc-ie'); for (const p of l.places ?? []) add(p.at, 'sc-place'); add(l.todAt, 'sc-tod'); }
  else if (l.kind === 'character') { add(l.nameAt, 'sc-name'); add(l.extAt, 'sc-ext'); }
  for (const m of l.text.matchAll(/\[\[[^\]]*\]\]/g)) cuts.push([m.index!, m.index! + m[0].length, 'sc-note']);
  cuts.sort((a, b) => a[0] - b[0]);
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [a, z, cls] of cuts) {
    if (a < at) continue;
    if (a > at) parts.push(l.text.slice(at, a));
    parts.push(<span key={a} className={cls}>{l.text.slice(a, z)}</span>);
    at = z;
  }
  parts.push(l.text.slice(at));
  const style: Record<string, string> = {};
  if (scene) style['--sc'] = placeColor(scene);
  if (l.speaker) style['--ec'] = nameColor(l.speaker);
  return <div className={`sc-l sc-k-${l.kind} ${scene ? 'sc-in' : ''}`} style={style}>{l.text ? parts : '\u00a0'}</div>;
}

const Preview: React.FC<{ text: string }> = ({ text }) => {
  const lines = classify(text);
  let scene: string | null = null;
  return (
    <div className="sc-help-pre">
      {lines.map((l, i) => {
        if (l.kind === 'chapter') scene = null; else if (l.kind === 'heading') scene = l.places?.[0]?.name ?? l.place ?? l.title ?? '';
        return <Row key={i} l={l} scene={l.kind === 'chapter' ? null : scene} />;
      })}
    </div>
  );
};

export const HelpDialog: React.FC<{ onClose: () => void; onInsert: (text: string) => void }> = ({ onClose, onInsert }) => {
  const [tab, setTab] = useState<'syntax' | 'keys' | 'examples'>('syntax');
  const [ex, setEx] = useState(0);
  const [copied, setCopied] = useState(false);
  const cur = EXAMPLES[ex];
  return (
    <>
      <div className="sc-pop-back" onMouseDown={onClose} />
      <div className="sc-help" role="dialog" aria-label="Script help" tabIndex={-1} ref={(el) => el?.focus({ preventScroll: true })} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <div className="sc-help-h">
          <b>Writing a script</b>
          <span className="sc-help-tabs">
            {([['syntax', 'Syntax'], ['keys', 'Shortcuts'], ['examples', 'Examples']] as const).map(([id, label]) => <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>)}
          </span>
          <button className="sc-help-x" onClick={onClose} title="close (Esc)"><L.X /></button>
        </div>
        <div className="sc-help-body">
          {tab === 'syntax' ? (
            <>
              <p className="sc-help-lead">The text is <a href="https://fountain.io" target="_blank" rel="noreferrer">Fountain</a>, plain text that screenwriting tools can read. A blank line separates elements; the editor colours each one as you type. Nothing here is required: a few lines of prose are a valid script.</p>
              <div className="sc-help-grid">{SYNTAX.map(([a, b]) => <React.Fragment key={a}><code>{a}</code><span>{b}</span></React.Fragment>)}</div>
              <p className="sc-help-lead">Every chapter and scene is saved as its own file and keeps its identity when renamed or moved. Characters and places are listed on the left as you leave the line they are on.</p>
            </>
          ) : null}
          {tab === 'keys' ? <div className="sc-help-grid">{KEYS.map(([a, b]) => <React.Fragment key={a}><code>{a}</code><span>{b}</span></React.Fragment>)}</div> : null}
          {tab === 'examples' ? (
            <>
              <div className="sc-help-ex">{EXAMPLES.map((e, i) => <button key={e.name} className={ex === i ? 'on' : ''} onClick={() => { setEx(i); setCopied(false); }}>{e.name}</button>)}</div>
              <p className="sc-help-lead">{cur.blurb}</p>
              <div className="sc-help-cols">
                <pre className="sc-help-src">{cur.text}</pre>
                <Preview text={cur.text} />
              </div>
              <div className="sc-help-act">
                <button onClick={() => { onInsert(cur.text); onClose(); }} title="add this example to the script after the line the caret is on"><L.CornerDownLeft /> Insert at the caret</button>
                <button onClick={() => { void navigator.clipboard?.writeText(cur.text).then(() => setCopied(true)); }}><L.Copy /> {copied ? 'Copied' : 'Copy'}</button>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </>
  );
};
