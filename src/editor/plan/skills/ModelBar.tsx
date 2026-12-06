// The thin bar on a text box while a `/command` is in it: which model that command will use.
import * as L from 'lucide-react';
import React from 'react';
import { findSkill, invocationOf, type Skill } from '../../../core/skills';
import { chooseModel, useTextChoice } from './run';

/** the text calls a skill that can run */
export function callsSkill(text: string, list: Skill[]): boolean {
  const inv = invocationOf(text, (n) => !!findSkill(list, n));
  const skill = inv ? findSkill(list, inv.name) : undefined;
  return !!skill && !skill.error;
}

interface BarProps { model: string; note?: string; test?: boolean; title: string; onClick?: () => void }
export const ModelBar: React.FC<BarProps> = ({ model, note, test, title, onClick }) => {
  const body = <><L.Cpu /><span>{model}</span>{note ? <small>{note}</small> : null}</>;
  const cls = `sk-model ${test ? 'test' : ''}`;
  // pressing it must not take the caret out of the box
  return onClick
    ? <button type="button" className={cls} title={title} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onClick(); }}>{body}</button>
    : <div className={cls} title={title}>{body}</div>;
};

/** for a box on a board or in the Generate bar: the model chosen under Generate → Text */
export const TextModelBar: React.FC = () => {
  const c = useTextChoice();
  const fake = c?.gateway.id === 'fake';
  return (
    <ModelBar onClick={chooseModel} test={fake} model={c ? `${c.gateway.label} · ${c.model.id}` : 'model…'} note={!c ? undefined : fake ? 'test output only' : c.gateway.paid ? undefined : 'free'}
      title={`the model this command will use: the one chosen under Generate → Text (click to change it)${fake ? '\\nFake answers with made-up test text' : ''}`} />
  );
};
