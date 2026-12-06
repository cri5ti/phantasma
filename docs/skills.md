# Skills

[Documentation](README.md) · [Plan](plan.md)

A skill is a stored instruction for writing one kind of prompt, for example a character reference sheet, a location sheet or
a video shot. Skills are called with `/name` on a card or in the AI panel:

```
/video_gen @mara @pier she lets the first lantern go
```

Format and design: [design/skills.md](../design/skills.md).

## Running a skill

- On a card, press **▶ Run**, or use **Run skill ▸** in the right-click menu (works on the selected cards). The result is
  written to a new card next to the source. `@mara` stays in the text, so **Generate video…** on the result attaches that
  card's pictures ([Generation](generate.md)).
- Typing **/** at the start of a line lists skills. **@** lists cards. `[[Title]]`, pasted pictures, `@card` (selected and
  linked cards), `@lyrics`, `@brief` and `@sections` are available in the same text.
- `/ai` is built in. The text after it is the instruction: `/ai make @script half as long`.
- While a `/command` is typed, a bar under the box shows the model that will answer. On a card the bar can be clicked to
  change it. Card runs use the gateway and model selected under **Generate → Text**. The mock gateway is used until
  another is selected.
- In the AI panel a skill stays active for follow-up messages until its chip is closed. Replies have **Copy** and
  **Make card**.

## Questions

A skill can ask questions before it runs. The options are buttons; a free-text answer is also accepted. **Skip, you
decide** lets the model choose.

![A card running /video_gen and asking for the camera movement](screenshots/plan-skill.webp)

On a result:

- **Run again** repeats the run with the same answers.
- **refine…** revises the result according to a note.
- **Preview what is sent** shows the request.

## Managing skills

**Skills…** in the canvas menu lists, creates, edits, duplicates and deletes skills.

![Skills dialog](screenshots/plan-skills.webp)

- Location: `<project>/skills/` (this project) or `~/.phantasma/skills/` (every project). The **project / global** switch
  moves a skill between them.
- Starters: `character_ref`, `location_sheet`, `video_gen`. They are read-only until copied with **Copy to project** or
  **Copy to global**.
- A skill is a folder with a `SKILL.md`: a YAML header followed by instructions in plain text. Any text editor can edit it.
