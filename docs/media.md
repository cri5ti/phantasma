# Media

[Documentation](README.md)

The Media stage lists the footage in the project's media folders and the compositions of the project. The same panel is
available in [Edit](edit.md) on the left of the player.

![Media library in details mode: the compositions, and the generated clips with folder, size, duration, frame rate, date and footage use](screenshots/media.webp)

## Library

- Files are added by dragging them in from the desktop, with the **+** button ([Import](interface.md#import)) or by pasting
  a picture or video (**Ctrl/⌘+V**). They are copied into a media folder and scanned.
- Sound files (wav, mp3, flac, m4a, aac, ogg) in the media folders are listed too, with their waveform as the thumbnail;
  the **audio** filter shows only them. The play button on its icon plays it (it turns into pause); selecting anything else stops it. Dropping one on the timeline, **Enter** or
  double-click adds it as an audio clip on an audio track (it never goes on a picture track).
- The badge on a thumbnail is the number of timeline clips that use the file.
- A [stem audio](daw.md#stem-audios) is one item with a layers mark. Dragging, renaming and deleting it acts on its whole
  folder; its stems show only in the DAW.
- Sounds imported while a folder is open here go into it, else into `media/audio/`. They can be in any folder and sub-folder.
- Clips on the timeline follow a sound file that is moved or renamed here.
- Views: tiles, list, details (size, duration, fps, last modified; click a column to sort by it, drag the line
  at its right to resize it, double-click that line to reset it; the widths are remembered). A folder tree on the side lists the media folders. A button adds
  further folders; they are saved in the project.
- Generated items have a small sparkle icon: click it to go to the card on the Plan board they were generated from. The
  right-click menu also goes to the generated card itself.
- In the list and details views every video has a **footage use** bar: a mini timeline of the file showing which parts
  the project uses. Black = never used, blue = once, then green, yellow, orange and red for parts used again and again
  (a looping clip counts once per round, a comp used twice counts twice). It follows the source second a clip shows
  (in-point, speed, time remap), not how long it stays on screen, and skips what an opaque clip above covers. Hover for
  the percentages; in details view click **Footage use** to put the least-used files first.
- Filters: all, video, image, **hide used**. The filter box matches names.
- Hovering a thumbnail shows a larger preview. Moving the pointer across it scrubs a clip; holding still plays it. The
  preview panel button (full view) keeps a permanent preview on the right.
- **Space** in the Media stage plays and pauses the selected video or sound. A video plays in the preview panel; without the
  panel it plays in the popup, which stays open until **Esc** or another selection. In Edit, Space plays the timeline.
- Keys: arrows select (**Shift** extends), **Enter** adds the selection at the playhead, **F2** renames the file,
  **Delete** deletes it, **Ctrl+A** selects all, double-click places on the timeline (compositions: opens them; stem audios: opens their stems in the DAW).
- Panel sizes in Edit: rail (opens as an overlay), docked, full width. **F2** in Edit hides the panel.

![Library with a green-screen picture selected and the preview panel on the right](screenshots/media-preview.webp)

![Context menu of a picture](screenshots/media-menu.webp)

The context menu of a picture: Add at the playhead, Split into tiles…, Rename, Delete file…, Plan board….

## Split into tiles

**Split into tiles…** cuts a contact sheet or grid into *columns × rows* pictures. The output goes to
`<folder>/<name>/<name>-01.png …` next to the source and is added as footage.

![Tile split dialog with a six-shot sheet, three columns and two rows](screenshots/media-split.webp)

Options: trim of grid lines (px), keying out a green background, covering a label in the top-left corner of each tile,
name and overwrite.

## Compositions

The **Compositions** list shows timelines that are used as media. **+ New** creates an empty one. See
[Compositions](compositions.md).

## Earlier stock downloads

Stock footage search was removed. Clips downloaded with it stay where they are (`media/stock/`, or `stock/` in older
projects) and remain ordinary footage in the library. Footage cards on a board can be sent to the Plan with a right-click
(**Plan board…**).
