# For agents working on or with phantasma

Read this first in every session.

## Two kinds of work

- **Changing phantasma itself** (this repository): [design/architecture.md](design/architecture.md) has the system map, the
  conventions agents must follow, the tests, and where to start for common tasks.
- **Making a film or a video in it**: use the phantasma MCP tools on the project the person has open, not its files. The skill
  [phantasma-plan](.claude/skills/phantasma-plan/SKILL.md) explains prompts made of cards, and generating.
  The person's guide is in [docs/](docs/README.md).

## Keep improving how we work: agent-ideas.md

[agent-ideas.md](agent-ideas.md) lists what would make our work together faster and better: the MCP tools, finding things,
the editor, our habits.

1. **At the start** of a session, read its *Next up* part.
2. **While working**, notice what costs extra calls, gives a wrong result, or makes the person repeat themselves.
3. **Before you finish**, add it there: what happened, the idea, where in the code. Raise the count if it is already listed.
4. Tell the person in one line what you added. Don't build an idea unless they ask.
5. When an idea is built, or the person decides against it, move it to *Resolved* with the date and what came of it, and update the docs and the changelog as usual.

Keep story, character and project details out of that file, and anything private.

## Picking up a film project

1. `list_open_projects`, then `plan_get_overview`: which project, which boards. `plan_get_outline` for a board: its shots, and how far each is.
2. `plan_get_changes` with `reviews: true` and `by: "person"`: their latest review, with the notes on the shots of a grid. A note about a
   whole picture is usually in the **title** of its card. For the state of a whole board: `plan_find_cards` by `verdict`.
3. `plan_list_generations`: what is running, and what finished since.
4. `plan_validate_board` before proposing anything.

## Rules that are easy to miss

- Only the person sends generations and judges results. Ask before using a picture they have not approved. A crop
  takes over the verdict of its source and the tools check it, except for crops made before 2026-12-29: ask for those.
- The board and the timeline are live and undoable, and the person may be editing them too. Never test in their open editor.
- Do not start a second server on a project (`npm run render`, `npm run still`, a script) while a generation is running or
  queued there: it picks the same jobs up. See B1 in agent-ideas.md.
- The working tree often holds other sessions' unfinished work: make small edits, never revert what is not yours.
