# Project manager

[Documentation](README.md)

`npm run manage` lists the project folders in the folder that contains the phantasma folder. Another root is passed as an
argument: `npm run manage -- ../my-videos`. The default port is 5170 (`--port` changes it).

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

## Opening projects

- **New project** creates a folder under the root.
- **Open** starts the editor for the project and opens it in a new tab. **Stop** shuts that editor down.
- Projects are served by the manager at `http://localhost:5170/p/<folder>/`. The URL includes a `#…` part that stores the
  stage and view. After the manager restarts, loading such a URL starts the project's editor again.
