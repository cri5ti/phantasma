// What skills add to a card: the Run line under a card that calls one, the questions of a run that is waiting for you,
// and the way on to generation under a prompt a skill wrote.
import * as L from 'lucide-react';
import React from 'react';
import { cardAsk, cardSkill, findSkill } from '../../../core/skills';
import type { BoardItem } from '../../../core/types';
import { editBoard } from '../actions';
import { gen } from '../gen/state';
import { pl } from '../state';
import { AskForm } from './AskForm';
import { answerCard, chooseModel, recipeSkill, runCard, useTextChoice } from './run';
import { openSkills, useSkills } from './state';

interface At { board: string; id: string }
const own = (e: React.SyntheticEvent) => e.stopPropagation();

export const AskBody: React.FC<{ b: BoardItem; at: At }> = ({ b, at }) => {
  const ask = cardAsk(b), run = cardSkill(b);
  if (!ask || !run) return null;
  const remove = () => editBoard(at.board, (d) => { d.board = d.board.filter((x) => x.id !== at.id); for (const g of d.board) if (g.members) g.members = g.members.filter((m) => m !== at.id); }, { label: 'Delete card' });
  return (
    <div className="sk-body">
      <div className="sk-head"><L.MessageCircleQuestion /> <b>/{run.name}</b> <span className="dim">asks</span></div>
      <AskForm key={ask.questions.map((q) => q.question).join('|')} questions={ask.questions} onAnswer={(a, skip) => void answerCard(at.board, at.id, a, skip)}>
        <span className="grow" />
        <button onClick={remove} title="delete this card"><L.Trash2 /></button>
      </AskForm>
    </div>
  );
};

const RunLine: React.FC<{ b: BoardItem; at: At; name: string }> = ({ at, name }) => {
  const skills = useSkills();
  const skill = findSkill(skills.list, name);
  const choice = useTextChoice();
  if (!skill || skill.error) {
    return (
      <div className="sk-run bad" onMouseDown={own} onDoubleClick={own}>
        <span title={skill?.error}><L.TriangleAlert /> {skill ? `/${skill.name} is broken` : `no skill /${name}`}</span>
        <button onClick={() => openSkills(skill?.name)}>{skill ? 'fix…' : 'skills…'}</button>
      </div>
    );
  }
  return (
    <div className="sk-run" onMouseDown={own} onDoubleClick={own}>
      <button className="go" onClick={() => { const { sel } = pl.get(); void runCard(at.board, at.id, sel.includes(at.id) ? sel : []); }} title={`run /${skill.name} — ${skill.description}\nthe result appears beside this card`}><L.Play /> Run</button>
      <button className="via" onClick={chooseModel} title="the model skills use: the one chosen under Generate → Text (click to change it)">
        {choice ? <>{choice.gateway.label} · {choice.model.id}{choice.gateway.paid ? '' : ' · free'}</> : 'model…'}
      </button>
    </div>
  );
};

const NEXT = { image: { label: 'Generate image…', icon: <L.Image /> }, video: { label: 'Generate video…', icon: <L.Film /> }, audio: { label: 'Generate audio…', icon: <L.AudioLines /> } };

/** under a card on a board: what a skill lets you do with it */
export const SkillFooter: React.FC<{ b: BoardItem; at: At }> = ({ b, at }) => {
  const skills = useSkills();
  if (b.gen || b.proposal || b.ask) return null;
  const inv = skills.loaded ? recipeSkill(b) : undefined;
  if (inv) return <RunLine b={b} at={at} name={inv.name} />;
  const run = b.source?.job ? cardSkill(b) : undefined;
  const next = run?.for && run.for !== 'text' ? NEXT[run.for] : undefined;
  if (!next) return null;
  const go = () => {
    if (pl.get().board !== at.board) pl.open(at.board);
    pl.set({ sel: [at.id] });
    gen.set({ what: run!.for! });
    gen.write('', true); // the box follows the selection again: @card
    window.dispatchEvent(new CustomEvent('mv-gen-open'));
  };
  return <div className="sk-run next" onMouseDown={own} onDoubleClick={own}><button onClick={go} title="open the Generate bar with this card as the prompt">{next.icon} {next.label}</button></div>;
};
