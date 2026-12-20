# Project manager

[Documentation](README.md)

`npm start` starts phantasma: one server for every project folder in the folder that contains the phantasma folder.
Another root is passed as an argument: `npm start -- ../my-videos`. The default port is 5170 (`--port` changes it).
The project manager is its front page, <http://localhost:5170>.

![Project manager with six projects, feature icons, tags and Open buttons](screenshots/manager.webp)

## Project list

- One row per project. A column of icons marks which features the project has: lyrics, song, word-timed lyrics,
  storyboard, timeline clips, rendered video. Missing features are dimmed.
- The sidebar contains:
  - quick views: lyrics only, song without video, in the editor, rendered, untagged;
  - has/lacks filters per feature (one click requires the feature, a second click excludes it);
  - tag filters.

  Each entry shows a live count.
- Search matches project names.

## Tags

Tags are free text, for example `draft`, `in progress`, `produced`, `published`. They are stored in
`.phantasma-manager.json` in the root folder, not in the projects.

## Opening, creating and renaming projects

- **Open** (or the project's name) opens its editor at `http://localhost:5170/p/<folder>/`. There is nothing to start
  or stop: every project is served by the same process. The URL includes a `#…` part that stores the stage and view.
- The first time a project is opened, its song is analysed and its media scanned; the page shows the progress and then
  turns into the editor. A song added later (lyrics-first projects) is analysed the next time the project is opened.
- **New project** creates a folder under the root and opens it.
- The pencil renames a project: the folder and the project's title. Not while a render, job or generation runs in it.
- The trash can deletes a project: the whole folder, permanently (nothing goes to the system trash). The project's name has
  to be typed to confirm. Not while a render, job or generation runs in it.
- Inside the editor, the project's name in the top bar is a switcher: the other projects (newest first, type to filter),
  **New**, **Rename**, the project's **Settings** and **All projects** (this page). Switching saves the open project
  first.
