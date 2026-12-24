// The notes pane: the script's Plan board embedded beside the text (the same canvas the Plan stage uses), and the list of
// links between words and cards.
import * as L from 'lucide-react';
import React from 'react';
import { boardExists } from '../../core/plan';
import type { ScriptLink } from '../../core/script';
import { PlanCanvas } from '../plan/Canvas';
import { useStore } from '../store';
import { cardText } from './notes';

export const NotesPane = React.forwardRef<HTMLDivElement, { board: string; head: React.ReactNode }>(({ board, head }, ref) => (
  <div className="sc-notes">
    <div className="sc-notes-h">{head}</div>
    <div className="sc-notes-host" ref={ref}><PlanCanvas boardId={board} /></div>
  </div>
));
NotesPane.displayName = 'NotesPane';

/** every link: the words, the card they are tied to, and what can be done with it */
export const LinksList: React.FC<{
  links: ScriptLink[]; orphans: Set<string>; onClose: () => void;
  jump: (l: ScriptLink) => void; show: (l: ScriptLink) => void; unlink: (id: string) => void; reattach: (id: string) => void;
}> = ({ links, orphans, onClose, jump, show, unlink, reattach }) => {
  useStore((s) => s.project.plan); // the cards' words and their being there change with the board
  const project = useStore((s) => s.project);
  return (
    <>
      <div className="sc-pop-back" onMouseDown={onClose} />
      <div className="sc-pop sc-links" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <div className="sc-pop-h">Links <small>words of the script tied to cards · select words and press ⌥L with a card chosen to tie more</small></div>
        <div className="sc-ver-list">
          {!links.length ? <div className="sc-empty">nothing is tied yet: select words and press ⌥↵ for a new note, or choose a card on the board and press ⌥L</div> : links.map((l) => {
            const gone = !boardExists(project, l.target.board) || cardText(l.target.board, l.target.id) === null;
            const orphan = orphans.has(l.id) || !!l.orphan;
            return (
              <div key={l.id} className={`sc-ver sc-link ${orphan ? 'orphan' : ''} ${gone ? 'gone' : ''}`}>
                <div className="sc-ver-t">
                  <b title={l.exact}>“{l.exact.length > 46 ? `${l.exact.slice(0, 46)}…` : l.exact}”</b>
                  <small>{gone ? 'its card was deleted' : cardText(l.target.board, l.target.id)}{orphan ? ' · words are gone from the text' : ''}</small>
                </div>
                {!orphan ? <button title="go to the words" onClick={() => jump(l)}><L.TextCursorInput /></button> : <button title="tie it to the words selected now" onClick={() => reattach(l.id)}>Re-attach</button>}
                {!gone ? <button title="show the card on the board" onClick={() => show(l)}><L.StickyNote /></button> : null}
                <button title="remove the link (the card stays)" onClick={() => unlink(l.id)}><L.Unlink /></button>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
};
