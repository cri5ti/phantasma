# Skills

Your own instructions for writing prompts (character references, location sheets, video shots…), called with `/name`
on a card or in the AI chat. A text model follows them and writes a prompt, several cards or a reply.

```
/video_gen @tony @script he turns slowly towards the window
```

A skill is only text. Nothing in a skill is ever executed.

Code: `src/core/skills.ts` (types, invocation, what the model is told, reading its answer), `server/skillsApi.ts`
(files), `src/editor/plan/skills/*` (UI). Runs are ordinary text generation jobs ([generate.md](generate.md)).

## Files

A skill is a folder holding a `SKILL.md`; its name is the folder's (letters, digits, `_`, `-`, up to 48).

| scope | where | |
|-------|-------|---|
| project | `<project>/skills/<name>/` | travels with the song |
| global | `~/.phantasma/skills/<name>/`, or `$PHANTASMA_HOME/skills/` | every project |
| starter | `skills/<name>/` in phantasma | read-only: copy one to change it |

One name, one skill: project wins over global over starter, and the Skills dialog marks the others “not used”.

```markdown
---
description: one line, shown in the / list
output: prompt        # prompt (default): one card · cards: several · reply: an answer in words
for: video            # image · video · text: what the prompt is for (adds “Generate video…” under results)
context: [lyrics]     # always sent along: lyrics, sections
questions: auto       # auto (default): the model may ask · never
inputs:               # asked in a form before anything is sent
  - id: camera
    ask: Camera movement?
    options: [static, dolly in]
    multi: false
include: [camera.md]  # more .md files, appended to the instructions; only from inside a skills folder
---
Instructions, in markdown.
```

The header is YAML: a value with `:` or `,` in it needs quotes. A file that can't be read is listed as broken, with
the reason, and can't run; it never stops the editor. Starters: `character_ref`, `location_sheet`, `video_gen`.

## Invocation

The first line that starts with `/name` of a known skill calls it; everything else in the text is the request. Code
spans and blocks are literal. A text that *begins* with an unknown `/word` is marked red.

| in the request | brings |
|----------------|--------|
| `@name` | the card titled `@name`, the nearest one ([plan.md](plan.md)); ambiguous = reported, not sent |
| `[[Title]]` | the card of that title on the board |
| `@card` | the selected cards and those the calling card links to |
| pasted pictures | the request's own files, `@Image1`… |
| `@lyrics` `@sections` | the song's lyrics, its sections (a card of that name wins). `brief` was retired with the director brief; a skill that still lists it loads, and it is ignored |

What those cards name and link to comes along. The model receives each reference's words and pictures labelled with a
**token**, and is told to answer with the tokens: `@tony` stays `@tony`, so **Generate** later attaches his pictures.
A card without a name or title is called by number (`@Image2`); its files are then copied onto the result card.

Results of a calling card are linked *from* it and are never read back as its material.

## `/ai`

Built in (`AI_SKILL`, scope `builtin`): the words after it are the instruction.

```
/ai three shot ideas for @script with @tony
```

- Same invocation, references, result cards, preview, **run again**, **refine…** and chat chip as any skill.
- Its output is `direct`: one card, or several when the request asks for several things. It may rewrite or translate a
  reference's words instead of only naming its token. It never asks questions.
- It needs words: `/ai` alone (or with only pictures) is not sent. It is not under **Run skill ▸**.
- It is not a file and is not listed in the Skills dialog. A skill folder named `ai` takes its place.

## Which model

While a `/command` is being typed, or stands in the box, a thin bar under the box names the model it will use: on
cards and in the Generate bar, the one chosen under Generate → Text (click the bar to change it; Fake is marked as test
output); in the AI chat, the panel's own. The shot prompt box in the inspector calls no skills and has no bar.

## On a card

- A card that calls a skill shows **▶ Run** and the model that will be used (the one chosen under Generate → Text;
  Fake until another is picked). Nothing runs by itself. Cards selected along with it are part of `@card`.
- The result is a new card beside it, filled like any generation (waiting card, history, cost, retry, check again).
- Right-click: **Run /name**, **Run skill ▸** (any skill, with the selection as `@card`), **Preview what is sent**,
  and on a result **Run /name again** and **refine…** (revises that result with your note).
- A `/name` typed into the Generate bar's prompt offers **Run**: the words go onto a card, which is run.

## Questions

1. `inputs` are asked first, on a card of their own; nothing is sent or paid until they are answered.
2. With `questions: auto` the model may answer with questions instead of a result: the waiting card shows them as
   option chips and a line to type in. At most two rounds.

**Skip, you decide** takes what is answered and asks no more. Answers are kept on the result, so **Run again** asks
nothing.

## In the AI chat

`/name …` applies the skill to the conversation (a chip above the box; × drops it), replacing the brainstorming
instructions for it and for the messages that follow. `inputs` use the same form; the model's own questions are
ordinary turns. Prompts come back as blocks with **Copy** and **Make card**. The chat uses the AI panel's own model.
`@names`, `[[titles]]` and the built-ins work in ordinary messages too. `/` and `@` complete as you type.

## Data

- `BoardItem.skill` (`CardSkill`): on cards a run made — name, calling card, request, `@card` selection, answers,
  rounds, files carried. `BoardItem.ask`: the questions a card is waiting on. Both are validated on read
  (`cardSkill`, `cardAsk`): a malformed one is ignored.
- `GenSpec.skill` (`SkillSpec`): the instructions as they were when sent, so retry sends the same; `GenJob.questions`.
- `_phantasma/plan-ai.json`: `skill` (the one in force); user messages keep `skill`, `sent`, `attach`, `carry`.

The model answers in JSON (`status`, `questions`, `cards`; strict schema). One that just writes is taken at its word,
except for `output: cards`.

## Server

`GET /api/skills` · `GET /api/skills/file?scope&name&file` · `POST /api/skills/{save,create,move,delete}`. Starters
are refused for writing; deleting moves the folder to `<skills>/.trash/`.

## Open / next

- Not built: scripts (code) in a skill; renaming in the dialog (duplicate and delete); importing a skill from a file.
- The chat has no preview of what is sent; the AI log shows it afterwards (`skill-<name>`).
