// The keyboard shortcuts of the open page (top bar button, or ?).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore, type Mode } from './store';
import { useDismiss } from './useDismiss';

type Group = [string, [string, string][]];

const EVERYWHERE: Group = ['Everywhere', [['⌘Z / ⇧⌘Z', 'undo / redo'], ['H', 'history of this page'], ['F4', 'show / hide the properties panel (Plan, Edit, DAW)'], ['?', 'this list']]];

const PAGES: Record<Mode, { name: string; groups: Group[] }> = {
  plan: {
    name: 'Plan',
    groups: [
      ['Canvas', [
        ['drag empty space', 'box-select'], ['wheel · middle-drag · Space+drag', 'pan'], ['Ctrl / ⌘ + wheel', 'zoom'],
        ['click / Shift-click', 'select / toggle'], ['drag a selected card', 'move the selection (Alt: free of the grid)'],
        ['Enter / F2', 'edit the card'], ['while editing: Enter · Ctrl / ⌘ + Enter · Esc', 'new line (next list item) · done · discard'], ['arrows', 'go to the next card'], ['Shift + arrows', 'move cards'], ['Alt + arrows', 'resize cards (up / down: a text card\'s height)'], ['+ / −', 'bigger / smaller card content (nothing selected: zoom)'], ['drag any edge of a card', 'resize it'],
        ['Ctrl+A', 'select all'], ['Ctrl+C / X / V', 'copy / cut / paste (a picture card copies as its image; an image pastes as a card)'], ['Ctrl+D / Ctrl+Shift+D', 'duplicate / as a reference'],
        ['Ctrl+G / Ctrl+Shift+G', 'group / ungroup'], ['Ctrl / ⌘ + F', 'frame the selection (nothing selected: a new frame under the pointer)'], ['Ctrl / ⌘ + 1 2 3 4 · 0', 'lay out the selected frame or group (or the board) as row, column, wrap, free · a frame\'s auto'], ['Delete', 'delete'], ['Esc', 'clear the selection'], ['#tag in the text', 'tag the card'], ['@name', 'refer to the card titled @name'], ['# heading · **bold** · - list · `code` · ``` block', 'markdown in a card'],
        ['drag cards onto a board', 'move them there (Alt: copy)'], ['hold dragged cards over a page card or a board', 'it opens, still dragging (Esc: put back)'],
      ]],
      ['Blocking timeline', [['Delete', 'take the blocks off the timeline'], ['Alt + drag', 'place freely (no snapping)'], ['Ctrl + wheel', 'zoom'], ['double-click', 'a new card at that time']]],
      ['Stages', [['Tab', 'to the stage used before this one (Plan ↔ Edit to begin with)']]],
    ],
  },
  lyrics: {
    name: 'Lyrics',
    groups: [['Lyrics', [
      ['Space', 'play / pause (the song, or the click track before there is one)'], ['↑ ↓', 'move the focus line'], ['Enter', 'edit the focused line'],
      ['Esc', 'finish editing / clear the selection'], ['Alt+↑ ↓', 'move the focused line (across blocks too)'], ['B', 'split the block at the focused line (no focus: idea board)'],
      ['G / Shift+G', 'add / remove a bar of pause after the block'], ['[ ]', 'previous / next block'], ['Ctrl+C / V', 'copy / paste block'],
      ['Ctrl+Shift+V', 'paste linked (shares lines with the original)'], ['Ctrl+D / Ctrl+Shift+D', 'duplicate / duplicate linked'], ['Delete', 'delete the selected block, span or tempo change'],
      ['+ − 0', 'zoom in / out / fit'], ['Ctrl + wheel', 'zoom (timeline: around the pointer)'], ['/', 'ask the AI'], ['Alt+[ ]', 'cycle the AI’s alternatives'],
      ['R', 'raw text view'], ['E', 'export'], ['F', 'analysis: findings, profile, shape, targets'], ['S', 'sound view (rhyme families)'], ['H', 'history graph (versions, forks)'], ['Ctrl+S', 'save a version'],
      ['drag block', 'move (later blocks follow) · Alt: only this one'], ['drag track', 'paint the brush label · Alt: erase · Ctrl: paint over spans'],
    ]]],
  },
  script: {
    name: 'Script',
    groups: [['Writing', [
      ['/ at the start of a line', 'insert a scene heading, character, chapter, beat, note, transition, title or lyrics line'], ['⌘Z / ⇧⌘Z', 'undo / redo the text'],
      ['⌥⇧↑ / ⌥⇧↓', 'move the scene (or chapter) under the caret up / down'], ['F2', 'rename the character or place under the caret everywhere it is written'], ['double-click INT / EXT or the time of day', 'change it'], ['double-click in the outline, Cast or Places', 'rename it where it stands (Enter applies, Esc keeps)'], ['⌘F', 'find'], ['pinch, or ⌘ / Ctrl + wheel', 'zoom the text (the slider in the top bar too)'], ['Tab / Enter in the / menu', 'accept'],
      ['⌥↵', 'a new note card for the selected words (or the word at the caret), tied to them'], ['⌥L', 'tie the card chosen on the notes board to the selected words'], ['click tied words', 'show their card on the notes board'],
    ]]],
  },
  storyboard: {
    name: 'Storyboard',
    groups: [['Timeline', [
      ['Space', 'play / pause the preview (from anywhere but a text box)'], ['↑ / ↓', 'the playhead to the previous / next item (line, paragraph, label), which gets selected'], ['Home', 'to the start'], ['click · drag the time bar', 'put the playhead there (scrub)'], ['click an empty place (nothing selected)', 'put the playhead there (the pointer is a cross); with a selection the click only deselects'], ['hold Shift over the timeline', 'the playhead follows the pointer: scrub without pressing'], ['⌘ / Ctrl + wheel, + / −', 'zoom the time axis'],
      ['click · Shift-click · drag over empty space', 'select clips · add to the selection · marquee'], ['⌘A', 'select every line'], ['drag a clip · its edges', 'move · trim (Alt: flip ripple for that drag)'],
      ['S', 'split the clip under the pointer, at the pointer'], ['L', 'lock / unlock the selected clips'], ['Alt+↑ / Alt+↓', 'nudge the selection (Shift: a second)'], ['Delete', 'delete the selected clips'], ['⌘Z / ⇧⌘Z', 'undo / redo'],
      ['⌘V', 'paste a picture (or a 3D range copied in the 3D stage) at the playhead'],
    ]]],
  },
  daw: {
    name: 'DAW',
    groups: [
      ['Transport and view', [
        ['Space', 'play / pause'], ['Enter', 'to the start (or the range start)'], ['← / →', 'playhead one beat (Shift: a bar)'], ['L', 'loop on / off'], ['I / O', 'loop start / end at the playhead'],
        ['G', 'snap on / off (Alt while dragging: free)'], ['+ / −, ⌘ wheel', 'zoom'], ['Shift+Z', 'fit the song'], ['Alt + wheel', 'track height'], ['Alt+Shift + drag', 'waveform scale (all tracks)'], ['M / Shift+M', 'mute / solo the focused track'], ['⌘S', 'save'],
      ]],
      ['Blocks', [
        ['V / C / B', 'select / split / sweep tool'], ['click lane', 'playhead'], ['drag lane', 'select a range (snaps) across tracks'], ['click / Shift-click block', 'select'],
        ['drag block', 'move (to another track too); drop overwrites'], ['drag block edges', 'trim'], ['drag top corners', 'fade in / out'], ['double-click block', 'open it in the Wave editor'],
        ['S', 'split selection / range at the playhead / range edges'], ['Delete', 'delete blocks / cut the range out'], ['⌘C / ⌘X / ⌘V', 'copy / cut / paste at the playhead (focused track)'],
        ['⌘D', 'duplicate after itself'], ['⌘A', 'select all'], ['sweep: drag → / ←', 'insert time / remove the time before the point, every track (Shift: one track)'],
        ['ruler top strip', 'drag: set the loop · drag it or its ends · double-click: on / off'],
      ]],
    ],
  },
  '3d': {
    name: '3D',
    groups: [
      ['Playing', [['Space', 'play / pause at the scene’s frame rate'], ['← / →', 'one frame back / forward (Shift: 10)'], ['↑ / ↓', 'previous / next shot (timeline marker)'], ['Home / End', 'first / last frame'], ['L', 'loop on / off']]],
      ['Looking', [['C', 'next camera (the scene’s own after the last)'], ['S', 'shadows and sky light on / off'], ['Z / X', 'shaded / scene light on / off'], ['B / W / R', 'outline / wireframe / random colours on / off']]],
      ['Free camera', [['V · Shift+V', 'free camera on / off · fly it to the camera that is looking'], ['drag', 'look (pan and tilt)'], ['Shift + drag · middle button', 'slide: truck and pedestal'], ['⌘ / Ctrl + drag', 'arc around the pivot (double-click a surface sets it)'], ['wheel', 'dolly toward the pointer'], ['⌘ / Ctrl + wheel · [ / ]', 'lens: continuous · stock lenses'], ['right button + W A S D Q E', 'fly (wheel: speed, Shift: faster, Alt: slower)'], ['Alt + arrows · Page Up / Down', 'nudge a centimetre (Shift: ten)'], ['Alt while dragging / scrolling', 'fine: a tenth'], ['H', 'level the horizon'], ['⌘ ⇧ C', 'copy Python that puts a Blender camera here']]],
      ['Range (for the storyboard)', [['I / O', 'the range starts / ends at the playhead (Shift: clear it)'], ['drag in the strip under the ruler', 'mark a range; its edges stick to the shots (Alt: any frame)'], ['double-click the strip', 'the shot under the pointer'], ['⌘ / Ctrl + C', 'copy the range: paste it in the Script stage’s storyboard']]],
      ['Timeline', [['click · drag', 'move the playhead (scrub)'], ['⌘ / Ctrl + wheel', 'zoom at the pointer'], ['wheel', 'scroll'], ['+ / −', 'zoom in / out'], ['F', 'fit the whole scene']]],
    ],
  },
  wave: {
    name: 'Wave',
    groups: [
      ['Transport and view', [
        ['Space / Shift+Space', 'play / pause · play the selection'], ['L', 'loop the selection on / off'], ['Home / Enter · End', 'to the start (of the selection) · the end'],
        ['← / →', 'cursor a pixel (a sample when zoomed in that far; Shift: 20 px)'], ['Alt+← / →', 'move the selection’s end'],
        ['+ / −, ⌘ / Ctrl + wheel', 'zoom (at the cursor / the pointer), down to single samples'], ['wheel', 'scroll'], ['Alt + wheel', 'waveform height'], ['Shift+Z / F', 'fit the whole edit / zoom to the selection'],
        ['click the ruler', 'move the cursor (drag: scrub)'], ['Esc', 'clear the selection · back to the stage you came from'],
      ]],
      ['Selecting and editing', [
        ['V / E', 'select / volume curve tool'], ['Z', 'snap selection edges to zero crossings (Alt while dragging: off)'], ['R', 'ripple / overwrite edit: what follows moves, or nothing moves (cuts leave silence, pastes write over)'],
        ['drag', 'select'], ['drag a selection edge', 'adjust it'], ['Shift-click', 'extend the selection'], ['double-click', 'select the piece under the pointer'],
        ['⌘X / ⌘C / ⌘V', 'cut / copy / paste (at the cursor, or over the selection)'], ['⌘D', 'duplicate after itself'], ['Delete', 'delete (what follows moves up)'],
        ['⌘L / ⌘T', 'silence / crop to the selection'], ['⌘A', 'select all'], ['right-click', 'every edit (reverse, fades, normalize…)'],
      ]],
      ['Volume curve (E)', [
        ['click', 'add a point (on the curve when you click near it)'], ['drag a point', 'move it (Shift: level only · Alt: fine)'], ['Alt + drag a stretch', 'bend it'],
        ['double-click a point', 'remove it'], ['right-click a point', 'set its level, straighten, remove, clear the curve'],
      ]],
    ],
  },
  media: {
    name: 'Media',
    groups: [
      ['Library', [['arrows', 'move the selection (Shift: extend)'], ['Enter', 'add at the playhead'], ['F2', 'rename the file'], ['Delete', 'delete'], ['Ctrl+A', 'select all'], ['double-click', 'place on the timeline (comps: open)'], ['Ctrl+V', 'paste a picture / video as footage']]],
    ],
  },
  edit: {
    name: 'Edit',
    groups: [
      ['Transport', [
        ['Space', 'play / pause'], ['← / →', 'one frame (Shift: a beat)'], ['Alt+← / →', 'nudge the selected lyric word 10 ms (Shift: 50 ms)'], ['Home / End', 'start / end'], ['[ ]', 'previous / next section, marker or cue'], ['J / K', 'previous / next keyframe of the selected clips'],
        ['I / O', 'set A / B at the playhead (Shift: clear)'], ['L', 'loop on / off'], ['F', 'player full screen'], ['R', 'transform HUD on the player'], ['M', 'add a marker'], ['C', 'add a cue'], ['T', 'tap the tempo'], ['A', 'auto-key on / off'],
      ]],
      ['Clips', [
        ['double-click', 'isolate the clip on the player (comps: open)'], ['Esc', 'exit isolation'], ['S', 'split the selected clip at the playhead'], ['V / B', 'normal / ripple edit mode'], ['N', 'nest the selection into a composition'], ['Ctrl+G / Ctrl+Shift+G', 'group / ungroup'],
        ['Ctrl+A', 'select all visible clips'], ['Ctrl+C / V', 'copy / paste clips or keyframes (an image or video pastes as footage)'], ['Ctrl+D', 'duplicate'], ['Delete', 'delete clips, keyframes or the selected transition'],
        ['1 … 9 / 0', 'tag the selected clips (again: off) / clear their tag'],
        ['Esc', 'clear the selection · leave a group or composition'], ['Alt + drag', 'duplicate / no snapping'], ['Ctrl+S', 'save'],
      ]],
      ['Properties', [
        ['click a row', 'make it the current property'], ['⌘ / Ctrl-click, Shift-click its name', 'select several / a range'], ['click an effect’s header', 'select the effect (⌘ / Ctrl, Shift: more)'],
        ['Ctrl+C / V', 'copy the selected properties or effects as JSON / paste them onto the selected clips'], ['Delete', 'remove the selected effects'], ['↑ ↓', 'previous / next property'], ['← →', 'change its value (Shift: ×10)'],
        ['⌘ / Ctrl + ← →', 'its previous / next keyframe'], ['Enter / Esc', 'into its field / let it go'], ['drag a slider or number', '← → change · ↑ ↓ 5× finer'], ['  … + Shift / Alt+Shift / Cmd', '10× slower / 100× slower / 10× faster'],
      ]],
      ['Path mask on the player', [
        ['click (drag)', 'a corner point (a curve) while drawing · select a shape · add a point on an edge'], ['Enter / double-click / first point', 'close the polygon'], ['drag a point, handle / inside a shape', 'move it / the whole shape'], ['double-click a point', 'corner ↔ smooth'], ['Alt+click, right-click a point', 'delete the point'], ['Alt+drag a handle', 'move it alone'], ['Delete', 'delete the selected shape'], ['Esc', 'stop drawing · deselect · leave'],
      ]],
      ['View', [['Ctrl + wheel', 'zoom (timeline, or the player)'], ['Shift + wheel', 'scroll the timeline'], ['Alt + wheel', 'track height'], ['F2', 'show / hide the Media panel'], ['Tab', 'to the stage used before this one (Plan ↔ Edit to begin with)']]],
    ],
  },
  render: { name: 'Render', groups: [['Render', [['Esc / Tab', 'back to the previous page']]]] },
};

let isOpen = false;
const subs = new Set<() => void>();
const setOpen = (v: boolean) => { isOpen = v; subs.forEach((f) => f()); };
export const openShortcuts = () => setOpen(true);
export const toggleShortcuts = () => setOpen(!isOpen);

const Dialog: React.FC = () => {
  const mode = useStore((s) => s.mode);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false));
  useEffect(() => {
    // the pages' own keys stay quiet underneath
    const was = (window as any).__mvModalKeys;
    (window as any).__mvModalKeys = true;
    return () => { (window as any).__mvModalKeys = was; };
  }, []);
  const page = PAGES[mode];
  return (
    <div className="keys-bg">
      <div className="keys-dlg" ref={ref}>
        <div className="keys-h"><b>Keyboard shortcuts</b><span className="dim">{page.name}</span><span className="grow" /><button onClick={() => setOpen(false)} title="close (Esc)"><L.X /></button></div>
        <div className="keys-body">
          {[...page.groups, EVERYWHERE].map(([name, keys]) => (
            <section key={name}>
              <h4>{name}</h4>
              {keys.map(([k, what]) => <div key={k} className="keys-row"><kbd>{k}</kbd><span>{what}</span></div>)}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};

export const ShortcutsHost: React.FC = () => (useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => isOpen) ? <Dialog /> : null);
