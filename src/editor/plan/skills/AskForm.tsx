// Questions to answer before (or between) a skill's runs: options to click, a line to type, or leave it to the model.
import * as L from 'lucide-react';
import React, { useState } from 'react';
import type { SkillAnswer, SkillQuestion } from '../../../core/types';

export const AskForm: React.FC<{ questions: SkillQuestion[]; onAnswer: (a: SkillAnswer[], skip: boolean) => void; children?: React.ReactNode }> = ({ questions, onAnswer, children }) => {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const answers = (): SkillAnswer[] => questions.map((q) => ({ id: q.id, q: q.question, a: [...(picked[q.id] ?? []), typed[q.id]?.trim() ?? ''].filter(Boolean).join(', ') }));
  const any = answers().some((a) => a.a);
  const own = (e: React.SyntheticEvent) => e.stopPropagation();
  const toggle = (q: SkillQuestion, o: string) => {
    const cur = picked[q.id] ?? [];
    setPicked({ ...picked, [q.id]: cur.includes(o) ? cur.filter((x) => x !== o) : q.multi ? [...cur, o] : [o] });
  };
  return (
    <div className="sk-ask">
      {questions.map((q) => (
        <div key={q.id} className="sk-q">
          <div className="sk-qt">{q.question}{q.multi ? <small> · any number</small> : null}</div>
          {q.options.length ? <div className="sk-opts" onMouseDown={own} onDoubleClick={own}>{q.options.map((o) => <button key={o} className={picked[q.id]?.includes(o) ? 'on' : ''} aria-pressed={!!picked[q.id]?.includes(o)} onClick={() => toggle(q, o)}>{o}</button>)}</div> : null}
          <input value={typed[q.id] ?? ''} placeholder={q.options.length ? 'or in your words…' : 'your answer…'} onMouseDown={own} onDoubleClick={own} onPaste={own}
            onChange={(e) => setTyped({ ...typed, [q.id]: e.target.value })}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && any) { e.preventDefault(); onAnswer(answers(), false); } }} />
        </div>
      ))}
      <div className="sk-acts" onMouseDown={own} onDoubleClick={own}>
        <button className="accent" disabled={!any} onClick={() => onAnswer(answers(), false)} title="send these answers"><L.CornerDownLeft /> Answer</button>
        <button onClick={() => onAnswer(answers(), true)} title="answer what you like; the rest the model decides, and it asks no more"><L.Dices /> Skip, you decide</button>
        {children}
      </div>
    </div>
  );
};
