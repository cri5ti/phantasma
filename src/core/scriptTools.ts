// The Script stage's tools, as an AI sees them: names, descriptions and input schemas. Like planTools.ts: shared by the
// editor (which runs them: src/editor/script/tools.ts) and the server (the MCP endpoint lists them even while no editor
// is open). Keep this file free of browser code.
import type { ToolSpec } from './planTools';

const NODE = { type: 'string', description: 'a chapter or scene id (sc_…, from script_get_overview)' };
const NODES = { type: 'array', items: { type: 'string' } };

export const SCRIPT_TOOL_SPECS: ToolSpec[] = [
  {
    name: 'script_get_overview',
    description: 'The script at a glance: every chapter and scene in order (id, title, synopsis, words, when it starts and how long it lasts: the storyboard\'s times, else an estimate), the characters and locations (with their pages), the note pages, the words tied to Plan cards, and the save state. Start here.',
    params: {},
    readOnly: true,
  },
  {
    name: 'script_read',
    description: 'The text of the script (Fountain), each chapter / scene under a line "=== [id]" (that line is not part of the text). Without nodes: the whole script. A chapter id brings its scenes too. A long script comes in parts: the answer says which offset to continue at.',
    params: {
      nodes: { ...NODES, description: 'chapter / scene ids; default: all' },
      offset: { type: 'integer', description: 'how many of the chosen nodes to skip (from a previous answer)' },
    },
    readOnly: true,
  },
  {
    name: 'script_search',
    description: 'Find words in the script text and in the character / location / note pages. Case-insensitive. Each hit gives the node or page id and the line.',
    params: { query: { type: 'string' }, regex: { type: 'boolean', description: 'the query is a regular expression' } },
    required: ['query'],
    readOnly: true,
  },
  {
    name: 'script_edit',
    description: 'Change words of the script by exact replacement: the way to change lines, dialogue, action or a heading. Each old_text must occur exactly once (in the node, when one is given) unless all is true. The edits apply in order, and all or none. Copy old_text exactly from script_read.',
    params: {
      edits: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            old_text: { type: 'string' },
            new_text: { type: 'string', description: 'empty deletes old_text' },
            node: { ...NODE, description: 'look only in this chapter / scene' },
            all: { type: 'boolean', description: 'replace every occurrence' },
          },
          required: ['old_text', 'new_text'],
        },
      },
    },
    required: ['edits'],
  },
  {
    name: 'script_write',
    description: 'Rewrite one chapter or scene (node + its whole new text, heading included), or the whole script (no node, replace_all: true; the old one is kept as a version). The text is Fountain: "# Chapter", "= synopsis", scene headings "INT. PLACE - NIGHT", character cues in capitals with the speech on the next lines, a blank line between elements. For small changes use script_edit.',
    params: {
      node: NODE,
      text: { type: 'string' },
      replace_all: { type: 'boolean', description: 'required to replace the whole script' },
    },
    required: ['text'],
    destructive: true,
  },
  {
    name: 'script_insert',
    description: 'Add new scenes or chapters (Fountain text, one or several, each starting with its heading) before or after a node, or at the end (the default). "after" a chapter means after its own heading text, before its first scene.',
    params: {
      text: { type: 'string' },
      before: NODE,
      after: NODE,
    },
    required: ['text'],
  },
  {
    name: 'script_move',
    description: 'Reorder: move scenes or chapters before another node (or to the end). A chapter takes its scenes along. Their ids and tied links stay.',
    params: {
      nodes: { ...NODES, description: 'neighbouring scenes / chapters to move' },
      before: { ...NODE, description: 'the node they go before; leave out for the end' },
    },
    required: ['nodes'],
  },
  {
    name: 'script_delete',
    description: 'Delete scenes or chapters. A chapter\'s scenes stay unless with_scenes is true. Only when the person asked for it.',
    params: { nodes: NODES, with_scenes: { type: 'boolean' } },
    required: ['nodes'],
    destructive: true,
  },
  {
    name: 'script_rename',
    description: 'Rename a character or a location everywhere: cues or headings, the mentions in the text, and the registry. A name already in use merges the two.',
    params: {
      name: { type: 'string', description: 'the current name, or its id (chr_… / loc_…)' },
      to: { type: 'string' },
      kind: { type: 'string', enum: ['character', 'place'], description: 'needed only when both have the name' },
    },
    required: ['name', 'to'],
  },
  {
    name: 'script_get_page',
    description: 'The page of a character, a location or a note: its label and markdown.',
    params: { page: { type: 'string', description: 'an id (chr_…, loc_…, pg_…) or a name / title' } },
    required: ['page'],
    readOnly: true,
  },
  {
    name: 'script_set_page',
    description: 'Write the page of a character, a location or a note (markdown), or make a new note page (new_title). md replaces the page; append adds under what is there. Don\'t overwrite what the person wrote unless asked.',
    params: {
      page: { type: 'string', description: 'an id (chr_…, loc_…, pg_…) or a name / title' },
      new_title: { type: 'string', description: 'make a new note page with this title (instead of page)' },
      md: { type: 'string' },
      append: { type: 'string' },
      label: { type: 'string', description: 'a character\'s / location\'s label, or a note\'s new title' },
    },
  },
  {
    name: 'script_versions',
    description: 'Named snapshots of the whole script: list them, save one (name), or load one over the working text (id; what is there is saved first).',
    params: {
      action: { type: 'string', enum: ['list', 'save', 'load'] },
      name: { type: 'string' },
      id: { type: 'string' },
    },
    required: ['action'],
  },
];
