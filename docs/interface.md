# Interface

[Documentation](README.md)

## Top bar

- **Stages**: Plan, Lyrics, DAW, Media, Edit, Render. **Tab** switches between Plan and Edit.
- **View** (eye icon): proxies, preview resolution, preview cache, zoom for the player and the timeline.
- **Undo, redo, history**: ⌘Z and ⇧⌘Z (Ctrl on Windows and Linux) step through the action list shown by **H**. See
  [History](history.md).
- **AI log**: every request sent to a model, with prompt and response.
- **Jobs**: background work (generations, analysis, optical flow, media scans). A badge counts finished jobs.
- **Keyboard shortcuts** for the open page: the keyboard button or **?**. See [Keyboard shortcuts](shortcuts.md).
- **Properties panel** toggle (**F4**) in Plan, Edit and the DAW.

Long-running actions report progress in a strip at the bottom of the window.

## Save state

Changes are saved automatically. The label beside the project name shows `saved`, `dirty`, `saving` or `error`.

## View menu

![View menu above the project inspector](screenshots/view-menu.webp)

- **proxies**: use reduced-size copies of the footage in the preview.
- **resolution**: generator resolution in the preview (¼, ½, full).
- **cache**: preview cache, with the number of seconds to keep (see [Edit](edit.md#preview-cache)).
- **Zoom · Player** and **Zoom · Timeline**: Out, In, Fit.

## Location in the URL

The current stage and view state are kept in the URL fragment, so a reload returns to the same place.
