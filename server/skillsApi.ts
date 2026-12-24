// /api/skills — the skill files. A skill is a folder with a SKILL.md (a YAML header and the instructions), plus any .md
// files it includes. Three places, in order of precedence: the project's skills/, yours (~/.phantasma/skills/, or
// $PHANTASMA_HOME/skills) and the starters that ship with phantasma (read-only). Spec: design/skills.md
//   GET  /api/skills                          → { skills, dirs }
//   GET  /api/skills/file?scope=&name=&file=  → { text }
//   POST /api/skills/save    {scope, name, file, text}
//   POST /api/skills/create  {scope, name, from?: {scope, name}}     a new one from the template, or a copy
//   POST /api/skills/move    {scope, name, to}                        project ⇄ global
//   POST /api/skills/delete  {scope, name}                            moved to <skills>/.trash/
// A skill is only text: nothing in it is ever executed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { BUILTINS, isBuiltin, isRetiredBuiltin, SKILL_NAME, SKILL_OUTPUTS, type Builtin, type FileScope, type Skill, type SkillOutput } from '../src/core/skills';
import type { SkillQuestion } from '../src/core/types';

type Send = (res: any, code: number, body: unknown) => void;

export const MAIN_FILE = 'SKILL.md';
const MAX_BYTES = 200_000;
const FILE_NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]{0,60}\.md$/u;
/** in order of precedence */
const ORDER: FileScope[] = ['project', 'global', 'starter'];

export type SkillDirs = Record<FileScope, string>;
export const skillDirs = (root: string, project: string): SkillDirs => ({
  project: path.join(project, 'skills'),
  global: path.join(process.env.PHANTASMA_HOME || path.join(os.homedir(), '.phantasma'), 'skills'),
  starter: path.join(root, 'skills'),
});

const inside = (dir: string, file: string) => file.startsWith(dir + path.sep);

const template = (name: string) => `---
name: ${name}
description: What this skill makes
# prompt = one card with a prompt · cards = several cards · reply = an answer in words
output: prompt
# the kind of generation the prompt is for: image, video or text
for: video
# always sent along: lyrics, sections
context: [lyrics]
# auto = the model may ask when something is unclear · never
questions: auto
# asked before anything is sent (optional)
# inputs:
#   - id: camera
#     ask: Camera movement?
#     options: [static, slow dolly in, handheld follow]
---

Write one prompt for the request. Always cover:

- the subject and what happens
- camera: lens, framing, movement
- the primary location, secondary locations, what is in the background
- light, time of day, colour
- continuity with the referenced characters and places

Ask me when the location or the action is unclear.
`;

function inputsOf(v: unknown, errors: string[]): SkillQuestion[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) { errors.push('inputs: a list is needed'); return []; }
  return v.flatMap((i: any, k): SkillQuestion[] => {
    if (typeof i === 'string') return [{ id: `i${k + 1}`, question: i, options: [] }];
    const question = String(i?.ask ?? i?.question ?? '').trim();
    if (!question) { errors.push(`inputs: entry ${k + 1} has no “ask”`); return []; }
    return [{ id: String(i.id || `i${k + 1}`), question, options: Array.isArray(i.options) ? i.options.map(String) : [], ...(i.multi ? { multi: true } : {}) }];
  });
}

/** a SKILL.md → a skill. Anything wrong with it is reported on the skill, never thrown */
export function parseSkill(text: string, name: string, scope: FileScope, at: { dir: string; root: string }): Skill {
  const errors: string[] = [];
  const m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  let head: Record<string, unknown> = {};
  if (m) {
    try { const y = parseYaml(m[1]); if (y && typeof y === 'object' && !Array.isArray(y)) head = y as Record<string, unknown>; else if (y) errors.push('the header is not a list of fields'); }
    catch (e: any) { errors.push(`header: ${String(e?.message ?? e).split('\n')[0]}`); }
  }
  let body = (m ? m[2] : text).replace(/\r\n/g, '\n').trim();
  const output = String(head.output ?? 'prompt') as SkillOutput;
  if (!SKILL_OUTPUTS.includes(output)) errors.push(`output: one of ${SKILL_OUTPUTS.join(', ')}`);
  const kind = head.for === undefined || head.for === null ? undefined : String(head.for);
  if (kind && !['text', 'image', 'video'].includes(kind)) errors.push('for: text, image or video');
  const list = (v: unknown): string[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : String(v).split(',')).map((x) => x.trim()).filter(Boolean);
  const context = list(head.context).map((c) => c.replace(/^@/, '').toLowerCase());
  for (const c of context) if (!isBuiltin(c) && !isRetiredBuiltin(c)) errors.push(`context: “${c}” is not one of ${BUILTINS.join(', ')}`);
  const inputs = inputsOf(head.inputs, errors);
  for (const inc of list(head.include)) {
    const f = path.resolve(at.dir, inc);
    if (!/\.md$/i.test(f) || !inside(at.root, f)) { errors.push(`include: ${inc} — only .md files inside the skills folder`); continue; }
    try {
      if (!inside(fs.realpathSync(at.root), fs.realpathSync(f))) throw new Error('outside');
      body += `\n\n## ${path.basename(f)}\n\n${fs.readFileSync(f, 'utf8').trim()}`;
    } catch { errors.push(`include: ${inc} is not there`); }
  }
  if (!body.trim()) errors.push('no instructions: write them under the header');
  let files = [MAIN_FILE];
  try { files = [MAIN_FILE, ...fs.readdirSync(at.dir).filter((f) => f !== MAIN_FILE && FILE_NAME.test(f)).sort()]; } catch { /* just the one */ }
  const firstLine = (m ? m[2] : text).split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? '';
  return {
    name, scope, output: SKILL_OUTPUTS.includes(output) ? output : 'prompt',
    description: String(head.description ?? firstLine).slice(0, 200),
    questions: !(head.questions === false || String(head.questions ?? '').toLowerCase() === 'never'),
    context: context.filter(isBuiltin) as Builtin[], inputs,
    ...(kind && ['text', 'image', 'video'].includes(kind) ? { for: kind as Skill['for'] } : {}),
    instructions: body.slice(0, MAX_BYTES), files, path: at.dir,
    ...(errors.length ? { error: errors.join(' · ') } : {}),
  };
}

export function listSkills(dirs: SkillDirs): Skill[] {
  const out: Skill[] = [];
  const taken = new Set<string>();
  const seenDirs = new Set<string>();
  for (const scope of ORDER) {
    const root = dirs[scope];
    // a project that is phantasma itself would list the starters twice
    if (seenDirs.has(path.resolve(root))) continue;
    seenDirs.add(path.resolve(root));
    let names: string[] = [];
    try { names = fs.readdirSync(root).filter((n) => SKILL_NAME.test(n)).sort((a, b) => a.localeCompare(b)); } catch { continue; }
    for (const name of names) {
      const dir = path.join(root, name);
      let text: string;
      try { text = fs.readFileSync(path.join(dir, MAIN_FILE), 'utf8'); } catch { continue; }
      const s = parseSkill(text, name, scope, { dir, root });
      if (taken.has(name.toLowerCase())) s.hidden = true; else taken.add(name.toLowerCase());
      out.push(s);
    }
  }
  return out;
}

export function skillsApi(root: string, project: string) {
  const dirs = () => skillDirs(root, project);
  const scopeOf = (v: unknown, writable: boolean): FileScope => {
    const s = String(v) as FileScope;
    if (!ORDER.includes(s)) throw new Error('no such place for skills');
    if (writable && s === 'starter') throw new Error('the starter skills are read-only: copy one to your project or to global first');
    return s;
  };
  const nameOf = (v: unknown) => {
    const n = String(v ?? '').trim().replace(/^\//, '');
    if (!SKILL_NAME.test(n)) throw new Error('a skill name is letters, digits, “_” and “-”, up to 48');
    return n;
  };
  const folder = (scope: FileScope, name: string) => path.join(dirs()[scope], name);
  const existing = (scope: FileScope, name: string) => {
    const d = folder(scope, name);
    if (!fs.existsSync(path.join(d, MAIN_FILE))) throw new Error(`there is no ${scope} skill /${name}`);
    return d;
  };
  const fileOf = (dir: string, v: unknown) => {
    const f = String(v || MAIN_FILE);
    if (!FILE_NAME.test(f)) throw new Error('a file in a skill is a .md file with a plain name');
    return path.join(dir, f);
  };
  const free = (scope: FileScope, name: string) => {
    let there: string[] = [];
    try { there = fs.readdirSync(dirs()[scope]); } catch { /* not made yet */ }
    if (there.some((n) => n.toLowerCase() === name.toLowerCase())) throw new Error(`there already is a ${scope} skill folder “${name}”`);
    return folder(scope, name);
  };

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname.replace(/^\/api\/skills\/?/, '');
    try {
      if (req.method === 'GET' && p === '') send(res, 200, { skills: listSkills(dirs()), dirs: dirs() });
      else if (req.method === 'GET' && p === 'file') {
        const d = existing(scopeOf(url.searchParams.get('scope'), false), nameOf(url.searchParams.get('name')));
        send(res, 200, { text: fs.readFileSync(fileOf(d, url.searchParams.get('file')), 'utf8') });
      } else if (req.method !== 'POST') send(res, 404, { error: 'unknown endpoint' });
      else {
        const b = await body();
        const name = nameOf(b.name);
        if (p === 'save') {
          const d = existing(scopeOf(b.scope, true), name);
          const text = String(b.text ?? '');
          if (text.length > MAX_BYTES) throw new Error('too long for a skill file');
          const f = fileOf(d, b.file);
          fs.writeFileSync(f + '.tmp', text);
          fs.renameSync(f + '.tmp', f);
        } else if (p === 'create') {
          const scope = scopeOf(b.scope, true);
          const to = free(scope, name);
          if (b.from) {
            const src = existing(scopeOf(b.from.scope, false), nameOf(b.from.name));
            fs.cpSync(src, to, { recursive: true });
            const f = path.join(to, MAIN_FILE);
            fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^(---[ \t]*\r?\n(?:(?!---)[^\n]*\n)*?name:[ \t]*)[^\r\n]*/, `$1${name}`));
          } else {
            fs.mkdirSync(to, { recursive: true });
            fs.writeFileSync(path.join(to, MAIN_FILE), template(name));
          }
        } else if (p === 'move') {
          const scope = scopeOf(b.scope, true), target = scopeOf(b.to, true);
          if (scope !== target) {
            const src = existing(scope, name);
            const to = free(target, name);
            fs.mkdirSync(path.dirname(to), { recursive: true });
            // the two places may be on different disks: copy, then remove
            fs.cpSync(src, to, { recursive: true });
            fs.rmSync(src, { recursive: true, force: true });
          }
        } else if (p === 'delete') {
          const scope = scopeOf(b.scope, true);
          const src = existing(scope, name);
          const bin = path.join(dirs()[scope], '.trash');
          fs.mkdirSync(bin, { recursive: true });
          fs.renameSync(src, path.join(bin, `${name}-${Date.now()}`));
        } else { send(res, 404, { error: 'unknown endpoint' }); return true; }
        send(res, 200, { skills: listSkills(dirs()), dirs: dirs() });
      }
    } catch (e: any) { send(res, 400, { error: String(e?.message ?? e) }); }
    return true;
  };
}
