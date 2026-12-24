# History

[Documentation](README.md)

**H**, or the clock button in the top bar, opens the history of the current stage: Lyrics, the DAW session, Plan or the
timeline.

![History panel: three named snapshots on a line, each with Load, Fork and a menu, above the working state](screenshots/history.webp)

## Actions

- Lists every edit of the session, named as it happens (for example "Volume · Drums" or "Move 'Spectrum'"), grouped in time
  blocks.
- Clicking an entry moves to that state, backward or forward. The list is the same one that ⌘Z and ⇧⌘Z walk.

## Snapshots

- A snapshot is a named save of the stage's state, for example `rough cut` or `chorus graded`.
- Snapshots form a graph. Saving after loading an older snapshot creates a **fork**.
- Operations: **Load**, **Fork**, **Diff** between two snapshots, star, notes.
- Loading a snapshot first stores the unsaved state as an automatic snapshot.

## Storage

- `history/daw/`: DAW snapshots.
- `history/script/`: Script versions (also reached from the **Versions** button of the Script stage).
- `history/timeline/`: Edit snapshots.
- `lyrics/versions/`: Lyrics versions.
- `history/plan/`: Plan snapshots.

See also [Files and formats](files.md).
