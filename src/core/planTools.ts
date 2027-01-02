// The Plan stage's tools, as an AI sees them: names, descriptions and input schemas. Shared by the editor (which runs
// them: src/editor/plan/tools.ts, so every change is a store edit with undo and autosave) and the server (the MCP
// endpoint lists them even while no editor is open: server/mcp.ts). Keep this file free of browser code.
import { CUE_COLORS } from './cues';

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON-schema properties of the input object */
  params: Record<string, unknown>;
  required?: string[];
  /** only reads (MCP readOnlyHint) */
  readOnly?: boolean;
  /** may remove the person's work (MCP destructiveHint) */
  destructive?: boolean;
  /** offered to outside agents only (the editor's own chat sees the screen already) */
  mcpOnly?: boolean;
}

const SNAP = { type: 'string', enum: ['bar', 'beat', 'none'], description: 'pull each time to the nearest bar start or beat; "none" keeps it exact (default)' };
const BOARD = { type: 'string', description: 'board id or name; omit for the board open in the editor' };
const IDS = { type: 'array', items: { type: 'string' } };
const TIME = { type: ['number', 'string'], description: 'seconds, or "m:ss.s"' };
const META = { type: 'object', additionalProperties: { type: ['string', 'null'] }, description: 'card metadata: free key → value fields (mood, shot, lens, status, location…); merged into what the card has, null removes a key' };
/** boards and frames lay their cards out themselves: positions and sizes are the exception */
const LAYOUT_NOTE = 'Rarely needed — leave it out: boards and frames lay out what is in them by themselves (auto layout), and new cards take the size of the cards around them.';
const DIRECTION = { type: 'string', enum: ['v', 'h', 'wrap'], description: 'how a new frame lays out its cards: "v" a column, "h" a row, "wrap" rows that wrap (default: across what it sits in — a column on a row board, wrapping rows on a column board)' };
const AT = { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, description: 'place them absolutely at this top-left point of the board, out of the auto layout' };
const CARD_SPEC = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'short name; "@name" makes it referable as @name from other cards' },
    text: { type: 'string', description: 'the card text (markdown; #tags inline; pictures as ![description](ideas/file.png))' },
    tags: IDS,
    meta: META,
    section: { type: 'string', description: 'instead of text: put this timeline section here as a block (id or title): a frame standing for that part of the song' },
    layout: { type: 'object', description: `${LAYOUT_NOTE} w: width in px; x, y: place this card absolutely there (out of the auto layout, on top)`, properties: { w: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' } } },
  },
};
const PLACE = {
  in: { type: 'string', description: 'put them into this frame (id or label), at the end of what it holds' },
  after: { type: 'string', description: 'or: right after this card (id), in the frame it is in' },
  block: { type: 'string', description: 'or: into the block of this timeline section (id or title) on the board; the block is made if the board has none' },
  frame: { type: 'string', description: 'put them in a new frame with this label (which goes where they would have gone)' },
  layout: { type: 'object', description: `${LAYOUT_NOTE} direction and w: of the new frame (frame); at: absolute placement`, properties: { direction: DIRECTION, w: { type: 'number', description: 'width of the new frame' }, at: AT } },
};

const GEN_PLACE = {
  in: { type: 'string', description: 'put the new card(s) into this frame (id or label); default: right after the cards the request is made from, in their frame' },
  after: { type: 'string', description: 'or: right after this card (id), in the frame it is in' },
  block: { type: 'string', description: 'or: into the block of this timeline section (id or title) on the board; the block is made if the board has none' },
  frame: { type: 'string', description: 'put them in a new frame with this label' },
  layout: { type: 'object', description: `${LAYOUT_NOTE} at: absolute placement; direction: of the new frame`, properties: { at: AT, direction: DIRECTION } },
};

export const PLAN_TOOL_SPECS: ToolSpec[] = [
  // ---- reading ----------------------------------------------------------------------------------------------------
  {
    name: 'plan_get_overview',
    description: 'The Plan stage at a glance: the song (length, tempo), the plan timeline\'s sections, the cues, every board and page (ids, card counts), the board open in the editor and what the person has selected. Start here. More: plan_get_audio_analysis (tempo, bars, energy, keys), plan_get_lyrics, plan_get_board (a board\'s cards), plan_find_cards.',
    params: {},
    readOnly: true,
    mcpOnly: true,
  },
  {
    name: 'plan_get_outline',
    description: 'A board as an outline, the same one the person can show in the editor: one line for each frame, in order, with how many clips, stills, prompts and texts are in it, what is approved, rejected, NOT JUDGED or WAITING, and whether it is finished (its clip is approved and nothing is left to do). Cards are listed only where something is open. Read this first: it is some twenty times shorter than plan_get_board. Then read the one frame you need (plan_get_board with frame). "not seen yet": an AI added or changed it and the person has not looked at it.',
    params: { board: BOARD, frame: { type: 'string', description: 'only this frame (id or label)' }, cards: { type: 'boolean', description: 'a line for every card too' } },
    readOnly: true,
  },
  {
    name: 'plan_get_board',
    description: 'The cards on a board (or in one frame of it), as a tree in layout order: frames with what they hold indented under them; ids, titles, text, tags, metadata, picture descriptions, links, references (with the section or card they stand for). Boards and frames lay out what is in them by themselves (a row, a column, or rows that wrap): order is what you control, not positions. Its "Validation" line says whether cards on it have bad references (plan_validate_board: which, and why). A whole board can be long: plan_get_outline says what is on it in a few lines; give frame to read one frame.',
    params: { board: BOARD, frame: { type: 'string', description: 'only this frame and what is in it (id or label)' } },
    readOnly: true,
  },
  {
    name: 'plan_validate_board',
    description: 'What is wrong on a board: each card with bad references and why each stands for nothing — an @name no card has, that is not seen from there, or that several cards share; a [[Title]] with no card on the board; a reference card or block whose card or section is gone — and each card whose words name a card the person rejected. Those the person dismissed are listed apart: leave them unless asked. plan_get_board already says whether there is anything to look up here.',
    params: { board: BOARD },
    readOnly: true,
  },
  {
    name: 'plan_find_cards',
    description: 'Search cards on every board (or one): by words in their title, text, metadata or picture descriptions (all words must match, any case), by #tags (all must match), by the person\'s verdict, and/or only cards with pictures. Returns one line per card with its board.',
    params: {
      query: { type: 'string' }, tags: IDS, board: { type: 'string', description: 'only this board (id or name)' },
      verdict: { type: 'string', enum: ['approved', 'rejected', 'open'], description: 'only cards the person approved / rejected, or generated ones not judged yet (open)' },
      pictures: { type: 'boolean', description: 'only cards with pictures' }, limit: { type: 'integer', description: 'at most this many (default 60)' },
    },
    readOnly: true,
  },
  {
    name: 'plan_get_changes',
    description: 'What changed on the cards, newest first: who changed each (the person, an AI, or a result that arrived), when, every field before and after (title, text, pictures, verdict, shots of a grid judged one by one with their notes, status, tags, metadata, links), the card as it is now and the card its prompt is on. Several changes to one card are one entry. Use it at the start of a session and whenever the person says they reviewed or changed something, instead of reading whole boards: reviews: true and by: "person" give their latest review. The answer ends its first line with the time to pass as since next time. Where cards are on the board is not logged.',
    params: {
      since: { type: ['string', 'number'], description: 'only what changed after this: a time ("2026-01-31T14:00:00Z", as an earlier answer gave it) or how long ago ("45m", "2h", "3d"). Default: the newest changes there are' },
      board: { type: 'string', description: 'only this board (id or name)' },
      by: { type: 'string', enum: ['person', 'agent', 'app'], description: 'only changes by the person, by an AI (agent), or results that arrived (app)' },
      reviews: { type: 'boolean', description: 'only cards that were approved, rejected or marked to do / done, or with a shot that was judged or got a note' },
      pictures: { type: 'boolean', description: 'also get the first picture of each card to look at (12 at most)' },
      limit: { type: 'integer', description: 'at most this many cards (default 40)' },
    },
    readOnly: true,
    mcpOnly: true,
  },
  {
    name: 'plan_get_cards',
    description: 'Cards in full: the whole text, every picture and clip with its description, metadata, tags, links (and cards linking to it), the frame or block it is in, what a frame / group / block holds, what a reference stands for, its page, where it came from (a generation\'s prompt).',
    params: { ids: IDS, board: { type: 'string', description: 'board id or name; omit to look on every board' } },
    required: ['ids'],
    readOnly: true,
  },
  {
    name: 'plan_get_lyrics',
    description: 'The lyrics: the lyric sheet (style prompt, then each block — verse, chorus… — with its time on the song and its lines) and/or the word-timed lyrics (each sung line with its start and end, and the plan section it falls in).',
    params: { sheet: { type: 'boolean', description: 'the lyric sheet (default true)' }, timed: { type: 'boolean', description: 'the timed lines (default true)' } },
    readOnly: true,
  },
  {
    name: 'plan_get_audio_analysis',
    description: 'What the song does: length, tempo map (bpm, metre), bar starts, the analysis\' sections where the music changes with their energy, loudness, bass, brightness and onset density, and the musical key (tonality) of the whole song, of each analysis section and of each plan timeline section. Keys are estimated from the audio (chroma): treat a low confidence as a guess. The first key detection of a song takes a few seconds.',
    params: {
      bars: { type: 'boolean', description: 'list bar start times (default true)' }, beats: { type: 'boolean', description: 'list every beat time (default false)' },
      key: { type: 'boolean', description: 'detect keys (default true)' },
    },
    readOnly: true,
  },
  {
    name: 'plan_list_images',
    description: 'The pictures and clips stored with the project (ideas/): their paths, sizes, and the cards showing each one (unused ones too). Any of these paths can be put on cards with plan_add_images.',
    params: { unused: { type: 'boolean', description: 'only those on no card' }, limit: { type: 'integer', description: 'default 100' } },
    readOnly: true,
  },
  {
    name: 'plan_view_images',
    description: 'Look at the pictures on cards (you get the images, with their paths, pixel sizes and descriptions). Use it before describing, splitting or cropping a picture.',
    params: { board: BOARD, cards: IDS, all: { type: 'boolean', description: 'every picture on each card (default: only the first)' } },
    required: ['cards'],
    readOnly: true,
  },

  // ---- the plan timeline -------------------------------------------------------------------------------------------
  {
    name: 'plan_set_sections',
    description: 'Block out the whole song: replace the timeline\'s sections with these (in time order; the first starts at 0 whatever you give; each runs to the next). Existing sections whose start stays close (or that keep their title) are kept, with their references and notes. Use for a full block-out or a re-cut.',
    params: { sections: { type: 'array', items: { type: 'object', properties: { start: TIME, title: { type: 'string' } }, required: ['start', 'title'] } }, snap: SNAP },
    required: ['sections'],
    destructive: true,
  },
  {
    name: 'plan_split_sections',
    description: 'Split the timeline at these times (each cut splits the section under it; an unsplit song becomes its first section). Optional titles name the new sections that start at each cut.',
    params: { times: { type: 'array', items: TIME }, titles: { type: 'array', items: { type: 'string' }, description: 'same order as times' }, snap: SNAP },
    required: ['times'],
  },
  {
    name: 'plan_update_sections',
    description: 'Rename sections, write notes on them, and/or move where they start (the boundary with the section before; the first section always starts at 0). A start is kept between its neighbours.',
    params: { items: { type: 'array', items: { type: 'object', properties: { section: { type: 'string', description: 'id or title' }, title: { type: 'string' }, notes: { type: 'string', description: 'replaces the section card\'s text' }, start: TIME }, required: ['section'] } }, snap: SNAP },
    required: ['items'],
  },
  {
    name: 'plan_merge_sections',
    description: 'Remove sections: each one\'s time goes to the section before it (the first one\'s to the next). References to removed sections on boards then point at nothing.',
    params: { sections: { type: 'array', items: { type: 'string' }, description: 'ids or titles' } },
    required: ['sections'],
    destructive: true,
  },
  {
    name: 'plan_edit_cues',
    description: `Add, change or remove cues (named marks on the song, shared with the edit timeline). A cue is a point, or a range when it has an end. Colours: ${CUE_COLORS.join(', ')} (the first is the default).`,
    params: {
      add: { type: 'array', items: { type: 'object', properties: { t: TIME, label: { type: 'string' }, end: { ...TIME, description: 'makes it a range ending here' }, color: { type: 'string' } }, required: ['t'] } },
      update: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, t: TIME, label: { type: 'string' }, end: { type: ['number', 'string', 'null'], description: 'a range\'s end; null makes it a point' }, color: { type: 'string' } }, required: ['id'] } },
      remove: IDS,
      snap: SNAP,
    },
  },
  {
    name: 'plan_select_sections',
    description: 'Select sections on the plan timeline so the person sees them (and can drag them onto a board).',
    params: { sections: { type: 'array', items: { type: 'string' }, description: 'ids or titles' } },
    required: ['sections'],
  },
  {
    name: 'plan_set_block_main',
    description: 'Choose what goes onto the Edit timeline for a section: a picture or clip of a card in the section\'s block becomes the block\'s main asset (it is added to the footage and placed over the section on the main timeline, replacing the block\'s previous main). off: true takes it off the timeline again.',
    params: {
      board: BOARD, block: { type: 'string', description: 'the block (its frame id) or its section (id or title)' }, card: { type: 'string', description: 'a card in the block' },
      image: { type: 'string', description: 'which of the card\'s pictures / clips (path); default the first' }, off: { type: 'boolean' },
    },
    required: ['block', 'card'],
  },

  {
    name: 'plan_add_to_footage',
    description: 'Add the pictures / clips of cards to the footage (so edit_add_clips can place them; they show in Media; this cannot be undone). They go to the folder of the media folders the board is set to (plan_set_media_folder; none set: media/generated/) unless you name another, under the name the file has unless you give one. Generated ones are linked there (the card keeps its file). Pictures the person put on the board themselves are MOVED there: the file leaves the board\'s folder and the cards showing it follow. A separate step from approving: approving (the person\'s mark on the card) does not do this, and you cannot approve for the person. Generated cards that are not approved are not added until the person has said so: the call fails naming them, you ask, and only after a yes you repeat it with use_unapproved: true. Returns the media id of each file.',
    params: {
      board: BOARD, ids: { ...IDS, description: 'the cards (all their pictures / clips that are not footage yet are added)' },
      image: { type: 'string', description: 'with one card: only this picture / clip (path)' },
      name: { type: 'string', description: 'what to call the file in the footage, without extension (default: the name it has; several files are numbered; a name that is taken gets a few random characters)' },
      folder: { type: 'string', description: 'the folder in the media folders, e.g. "scene 2" (made if it is not there; default: the board\'s)' },
      use_unapproved: { type: 'boolean', description: 'set true ONLY after the person said you may use cards they have not approved' },
    },
    required: ['ids'],
    mcpOnly: true,
  },

  // ---- boards ----------------------------------------------------------------------------------------------------
  {
    name: 'plan_create_board',
    description: 'Make a new board (optionally open it). Returns its id. It lays out what is on it one under the other, and frames on it as wrapping rows: a frame a scene, in it a frame a shot.',
    params: { name: { type: 'string' }, layout: { type: 'string', enum: ['v', 'h', 'wrap'], description: 'rarely needed: another layout than a column' }, open: { type: 'boolean', description: 'open it on screen (default false)' }, media_folder: { type: 'string', description: 'where its pictures and clips go when they are added to the footage, e.g. "scene 2" (see plan_set_media_folder)' } },
    required: ['name'],
  },
  {
    name: 'plan_set_media_folder',
    description: 'Set the folder (in the media folders) that pictures and clips of a board go to when they are added to the footage, e.g. "scene 2" for the board of scene 2: plan_add_to_footage, the person\'s To footage button and placing on the timeline all start from it. Its pages use it too unless they have their own. Footage already added stays where it is.',
    params: { board: BOARD, folder: { type: 'string', description: 'a folder name or path in the media folders ("" = back to the usual one)' } },
    required: ['folder'],
  },
  {
    name: 'plan_rename_board',
    description: 'Rename a board (a page: its card\'s title).',
    params: { board: BOARD, name: { type: 'string' } },
    required: ['name'],
  },
  {
    name: 'plan_delete_board',
    description: 'Delete a board and everything on it (the main "Ideas" board cannot be deleted). Only when the person asks for it.',
    params: { board: { type: 'string', description: 'board id or name' } },
    required: ['board'],
    destructive: true,
  },
  {
    name: 'plan_open_board',
    description: 'Show a board in the editor, optionally selecting and scrolling to some of its cards.',
    params: { board: BOARD, cards: IDS },
  },
  {
    name: 'plan_make_pages',
    description: 'Pages are boards inside cards. Turn each of these cards into a page (the card stays, as the heading of a board of its own: add cards there with board = the new page id). With a title and two or more cards: move those cards onto one new page, and a card with that title takes their place. remove: true takes a card\'s page away (its cards come back onto the board, beside it).',
    params: { board: BOARD, ids: IDS, title: { type: 'string' }, remove: { type: 'boolean' } },
    required: ['ids'],
  },

  // ---- cards -------------------------------------------------------------------------------------------------------
  {
    name: 'plan_add_cards',
    description: 'Put cards on a board: text cards (title / text / #tags / metadata) and/or timeline sections as blocks ({section}). The board lays them out by itself: they go at the end of the board, into a frame (in), right after a card (after), into a block (block), optionally in a new frame of their own (frame); you never need positions or sizes. Returns their ids. To plan around a section, put the cards about it in its block ({block}): a block is a frame for that part of the song, and the pictures / clips of the cards in it are the candidates for the editor timeline there (one generated in it goes there by itself while nothing else is).',
    params: { board: BOARD, cards: { type: 'array', items: CARD_SPEC }, ...PLACE },
    required: ['cards'],
  },
  {
    name: 'plan_update_cards',
    description: 'Change cards on a board: title, text (replace or append; replacing keeps the pictures on the card), tags, metadata, status (to do / done), the pictures it shows (a new order, or fewer). The person sees what you changed marked on the card, word by word: change only the words that need it, and say why. On a reference card or a block, title and text go to the card or section it stands for. To move cards or change their order use plan_put_in_frame.',
    params: {
      board: BOARD,
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' }, title: { type: 'string' }, text: { type: 'string', description: 'new words; the card\'s pictures stay' }, append_text: { type: 'string' },
            why: { type: 'string', description: 'why you change it, in a few words the person recognises ("your note: fixed camera"). It is shown on the card beside the words you took out and put in, until they have looked' },
            drop_pictures: { type: 'boolean', description: 'with text: remove the card\'s pictures too' }, pictures: { ...IDS, description: 'the card\'s pictures / clips (paths) in the order to show them; those left out are taken off the card (the files stay)' },
            tags: IDS, meta: META,
            status: { type: 'string', enum: ['todo', 'done', 'none'], description: 'the to-do mark on a card, frame or group: still to do, done (it fades), or none. Set it when the person asks, or for work they gave you' },
            layout: { type: 'object', description: `${LAYOUT_NOTE} w: width; x, y: place it absolutely there (out of the auto layout); absolute: false puts it back into the auto layout`, properties: { w: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, absolute: { type: 'boolean' } } },
          },
          required: ['id'],
        },
      },
    },
    required: ['items'],
  },
  {
    name: 'plan_delete_cards',
    description: 'Remove cards from a board (a frame or group removed keeps what it held, where it is). Only when the person asks for it.',
    params: { board: BOARD, ids: IDS },
    required: ['ids'],
    destructive: true,
  },
  {
    name: 'plan_arrange',
    description: 'Put a board, or what is in one frame, in order in one go (one undo step): send the outline you want, as a nested list. A string is the id of a card or frame, { frame, items } is a frame with what goes in it, in that order: `frame` is the id or label of one that exists, or the label of a new one. What you leave out stays where it is, after what you name there; frames left empty by it go. You say what belongs together and in which order; the editor does the rest. Use this instead of many plan_frame_cards / plan_put_in_frame / plan_set_layout calls. What reads best: a frame a scene, in it a frame a shot (its time and a short name as the label), in that the still, the prompt and the result. Returns the outline as it is now. Example: [{"frame": "Scene 1", "items": ["b1", {"frame": "0:14 · the bench", "items": ["b2", "b3", "b4"]}, "f9"]}]',
    params: {
      board: BOARD,
      items: {
        type: 'array',
        items: {
          anyOf: [
            { type: 'string', description: 'the id of a card or a frame (a frame keeps what is in it)' },
            {
              type: 'object',
              properties: {
                frame: { type: 'string', description: 'the id or label of a frame, or the label of a new one' },
                title: { type: 'string', description: 'a new label for a frame that exists' },
                layout: { type: 'string', enum: ['auto', 'v', 'h', 'wrap'], description: 'rarely needed: how it lays out what is in it (left out: as it was; new: auto)' },
                items: { type: 'array', items: {}, description: 'what goes in it, in order: ids and frames again' },
              },
              required: ['frame'],
            },
          ],
        },
      },
      into: { type: 'string', description: 'only what is in this frame (id or label); left out: the board itself' },
    },
    required: ['items'],
  },
  {
    name: 'plan_frame_cards',
    description: 'Put a labelled frame around cards that are in the same place (on the board itself, or in the same frame): the frame takes the place of the first of them and lays them out in their order.',
    params: { board: BOARD, ids: IDS, title: { type: 'string' }, layout: { type: 'string', enum: ['v', 'h', 'wrap', 'free'], description: 'how the frame lays them out (default: across what it sits in — a column on a row board, wrapping rows on a column board)' } },
    required: ['ids', 'title'],
  },
  {
    name: 'plan_put_in_frame',
    description: 'Move cards — or change their order — in the auto layout: into a frame or a section\'s block, or onto the board itself (frame: ""), at the end or right before / after a card there. Use it to reorder cards within the frame they are already in.',
    params: {
      board: BOARD, ids: IDS, frame: { type: 'string', description: 'a frame id or label, a block\'s section (id or title), or "" for the board itself' },
      before: { type: 'string', description: 'right before this card (id) in that frame' }, after: { type: 'string', description: 'or: right after this card (id)' },
    },
    required: ['ids', 'frame'],
  },
  {
    name: 'plan_set_layout',
    description: 'How a board or a frame lays out what is in it: a row (h), a column (v), rows that wrap (wrap), or no auto layout at all (free: everything placed by hand). A frame set to auto goes across what it sits in (a column on a row board, wrapping rows in a column). Boards are rows by default. Only when the person asks for a different arrangement.',
    params: {
      board: BOARD, frame: { type: 'string', description: 'a frame id or label (omit: the board itself)' },
      layout: { type: 'string', enum: ['h', 'v', 'wrap', 'free', 'auto'] }, w: { type: 'number', description: 'rarely needed: a width for the frame (left out: as wide as what it holds; rows then wrap at 2000)' },
    },
    required: ['layout'],
  },
  {
    name: 'plan_group_cards',
    description: 'Group cards: a group lays its cards out by itself — in a column (v), a row (h) or a mosaic (wrap). Delete the group (plan_delete_cards) to ungroup; its cards stay.',
    params: { board: BOARD, ids: IDS, layout: { type: 'string', enum: ['v', 'h', 'wrap'], description: 'default v' } },
    required: ['ids'],
  },
  {
    name: 'plan_link_cards',
    description: 'Link a card to the cards it builds on (their text and pictures are folded into its prompt), or unlink.',
    params: { board: BOARD, from: { type: 'string' }, to: IDS, unlink: { type: 'boolean' } },
    required: ['from', 'to'],
  },
  {
    name: 'plan_add_references',
    description: 'Put reference cards on a board: each stands for a card on any board (or a timeline section) and shows it; text typed into a reference goes to its source. view "card" shows the whole source card, "index" a numbered dot.',
    params: {
      board: BOARD,
      targets: { type: 'array', items: { type: 'object', properties: { card: { type: 'string' }, board: { type: 'string', description: 'the source card\'s board (default: search every board)' }, section: { type: 'string', description: 'or a timeline section (id or title)' } } } },
      view: { type: 'string', enum: ['card', 'index'] },
      ...PLACE,
    },
    required: ['targets'],
  },
  {
    name: 'plan_move_cards',
    description: 'Move (or copy) cards to another board; what a frame or group holds goes with it.',
    params: { from: BOARD, to: { type: 'string', description: 'board id or name' }, ids: IDS, copy: { type: 'boolean' } },
    required: ['to', 'ids'],
  },

  // ---- pictures ----------------------------------------------------------------------------------------------------
  {
    name: 'plan_add_images',
    description: 'Put pictures (or video clips) on the board: as new cards (one each, laid out by the board), or onto an existing card. Each picture comes from a project path (plan_list_images), a URL to download, a file on this computer (absolute path), or base64 data. Give each a description (what is in it) when you can.',
    params: {
      board: BOARD,
      card: { type: 'string', description: 'add them to this card instead of making new cards' },
      images: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            src: { type: 'string', description: 'a project path (ideas/…)' }, url: { type: 'string', description: 'http(s) address of a picture to download' },
            file: { type: 'string', description: 'absolute path of a picture on this computer' }, data: { type: 'string', description: 'base64 picture data' },
            name: { type: 'string', description: 'file name to store it under' }, description: { type: 'string' }, title: { type: 'string' }, text: { type: 'string' }, tags: IDS, meta: META,
          },
        },
      },
      ...PLACE,
    },
    required: ['images'],
  },
  {
    name: 'plan_describe_images',
    description: 'Write the description (alt text) of pictures on cards: what is in the picture — subject, framing, light, colour, mood. It is shown when hovering the picture, searched by plan_find_cards and read back by plan_get_board / plan_get_cards.',
    params: {
      board: BOARD,
      items: { type: 'array', items: { type: 'object', properties: { card: { type: 'string' }, image: { type: 'string', description: 'which picture (path); default the card\'s first' }, description: { type: 'string' } }, required: ['card', 'description'] } },
    },
    required: ['items'],
  },
  {
    name: 'plan_split_image',
    description: 'Cut a picture made of several (a reference grid, contact sheet, storyboard page) into one new card per cell, row by row, laid out like the grid next to the source card (or in a new frame). Without rows/cols the grid is found from the gutters between the pictures; with them (count them on the picture: best), each cut goes to the gutter nearest an even cut, so rows / columns of different sizes still split right. A title or caption band around the grid is left out. Each cell\'s plain border is trimmed (trim: false keeps it). Optional titles / texts per cell, row by row. The source card is not changed; the new cards remember what they were cut from and take over its verdict (that of their shot, when the person judged shots one by one). You get the new cards\' ids and their pictures, so you can describe each one with plan_describe_images.',
    params: {
      board: BOARD, card: { type: 'string', description: 'the card with the picture' }, image: { type: 'string', description: 'which of its pictures (path); default the first' },
      rows: { type: 'integer' }, cols: { type: 'integer' }, trim: { type: 'boolean' },
      titles: { type: 'array', items: { type: 'string' } }, texts: { type: 'array', items: { type: 'string' } }, frame: { type: 'string', description: 'put the new cards in a new frame with this label' },
    },
    required: ['card'],
  },
  {
    name: 'plan_crop_image',
    description: 'Cut regions out of a card\'s picture into new cards (one per region), next to the source card or in a new frame. Regions are fractions of the picture (0–1: x, y from the top-left, w, h) unless units is "px". The source is not changed; the new cards remember what they were cut from and take over its verdict. You get the new pictures back.',
    params: {
      board: BOARD, card: { type: 'string' }, image: { type: 'string', description: 'which of its pictures (path); default the first' },
      regions: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, title: { type: 'string' }, text: { type: 'string' } }, required: ['x', 'y', 'w', 'h'] } },
      units: { type: 'string', enum: ['fraction', 'px'] }, frame: { type: 'string' },
    },
    required: ['card', 'regions'],
  },
  {
    name: 'plan_generate_image',
    description: 'Make a picture with the editor\'s local picture model (free, on this computer, started at once) from a prompt — or, with edit, change an existing picture by instruction — and put it on a card (a new card unless card is given). Waits until it is made (a few seconds each).',
    params: {
      board: BOARD, card: { type: 'string', description: 'put the picture(s) on this card' }, prompt: { type: 'string' },
      name: { type: 'string', description: 'what to call the result\'s file: short and telling, letters, numbers, - and _ , e.g. "scene2-shot3-wide" (no extension; a name that is taken gets a few random characters). It is what the file is called on the card, in the footage and on the timeline: always give one' },
      edit: { type: 'string', description: 'path of a picture to edit by the prompt (it keeps its size)' },
      width: { type: 'integer' }, height: { type: 'integer', description: 'default 1024×1024' }, count: { type: 'integer', description: '1–4 (default 1)' },
    },
    required: ['prompt', 'name'],
  },
  // ---- generation through gateways: prepared by an agent, sent by the person ---------------------------------------
  {
    name: 'plan_list_generation_models',
    description: 'What the generation gateways and their picture / video / audio models can do: which gateways are set up (and which cost money), each model with its tags, list price and the references it takes (first frame, reference pictures…). With model: that model\'s parameters in full (names, choices, ranges, defaults) and what each reference may be used as. Read this before plan_prepare_generation.',
    params: {
      what: { type: 'string', enum: ['image', 'video', 'audio'], description: 'default: all' },
      gateway: { type: 'string', description: 'one gateway (openai, apimart, local, fake…)' },
      model: { type: 'string', description: 'one model id, for its full parameters' },
    },
    readOnly: true,
    mcpOnly: true,
  },
  {
    name: 'plan_list_generations',
    description: 'What was generated before in this project, newest first: id, when, model, status, size, cost, the prompt, the result files (project paths you can use as references or plan_view_images) and the card it is on. Also shows a generation the person has just confirmed, while it runs.',
    params: {
      what: { type: 'string', enum: ['image', 'video', 'audio', 'text'] },
      status: { type: 'string', enum: ['running', 'done', 'error', 'cancelled'] },
      model: { type: 'string', description: 'part of a model id' },
      search: { type: 'string', description: 'words of the prompt' },
      limit: { type: 'integer', description: 'default 15, at most 60' },
    },
    readOnly: true,
    mcpOnly: true,
  },
  {
    name: 'plan_get_generation',
    description: 'One generation in full: the prompt as written and as sent, the parameters, the references and their uses, size, cost, error, and its pictures to look at.',
    params: { id: { type: 'string' } },
    required: ['id'],
    readOnly: true,
    mcpOnly: true,
  },
  {
    name: 'plan_prepare_generation',
    description: 'Propose a picture, video or audio (spoken lines / dialogue) generation for the person to confirm. Audio: the words are written one turn a line as @Name: [delivery tag] words (e.g. @Daniel: [muttering] Give me a break…), usually just @card on a card holding those lines; each speaker\'s voice is a card titled @Name with a line "voice_id: …" in its text (or voice_id metadata); that card\'s other words are not sent. Nothing is sent, and you cannot send it: this builds the request exactly as the Generate bar does (@card = the selected cards, @name = a card titled @name, [[Title]] a card of the board; pictures pasted as ![](ideas/file.png) become references), puts it on the board as a PROPOSAL CARD (right after the cards it is made from unless you say where: in, after, block, frame), opens its review, and returns the expanded prompt, the references with their uses, the parameters, the shape and the cost, with every error and warning. The person sends it from the card or the review, or discards it; closing the review keeps the card on the board to decide later (also after a reload), so you may propose several in a row and the person can send them one at a time. Once sent, the card waits for the result and then shows it; plan_list_generations shows it too. THIS CALL WAITS: it returns once the person has sent or discarded it and the generation has ended, saying DONE (with the result files and the card), FAILED (with the error) or CANCELLED (discarded, or stopped); the person has to act in the editor and generation takes a while (the answer gives an estimate: pictures tens of seconds, videos minutes), so if `wait` seconds pass first it answers STILL IN PROGRESS with ids for plan_wait_generations. To propose several to be decided one by one, pass wait: 0 to each and wait for them together afterwards. Never propose the same request again while one is still open. GENERATED cards the person has not APPROVED (each says so in plan_get_board; rejected ones even less) are not used as references until the person has said so: the call fails naming them, you ask the person, and only after a yes you repeat it with use_unapproved: true. Use plan_list_generation_models first to pick a gateway, model and valid parameters. Without gateway the editor\'s current one is used: the one chosen in the editor, else "fake", a free mock that makes placeholder files (name a real gateway to make real ones).',
    params: {
      what: { type: 'string', enum: ['image', 'video', 'audio'] },
      prompt: { type: 'string', description: 'the words, with @card / @name / [[Title]] / pasted pictures as above' },
      name: { type: 'string', description: 'what to call the result\'s file: short and telling, letters, numbers, - and _ , e.g. "scene2-shot3-wide" (no extension; a name that is taken gets a few random characters). It is what the file is called on the card, in the footage and on the timeline: always give one' },
      wait: { type: 'integer', minimum: 0, maximum: 7200, description: 'seconds this call may wait for the outcome (default 120, at most 900, unless the editor\'s settings say otherwise; 0 = answer at once and use plan_wait_generations later)' },
      gateway: { type: 'string' },
      model: { type: 'string', description: 'model id (default: the one the editor has chosen for the gateway)' },
      params: { type: 'object', description: 'the model\'s parameters by key (aspect_ratio, resolution, duration…); only what you set is sent. A video made from cards inside a block is as long as the block unless you set duration' },
      roles: { type: 'object', additionalProperties: { type: 'string', enum: ['reference', 'first_frame', 'last_frame', 'mask', 'video', 'audio', 'off'] }, description: 'what a reference picture is used as, by its path as it is now (default: reference). A path that is not in the request, or a use the model does not take, is an error' },
      select: { ...IDS, description: 'card ids on the board that @card stands for (default: what is selected in the editor)' },
      count: { type: 'integer', description: 'requests to make, 1–8 unless the editor\'s settings allow another number (default 1); each is paid for' },
      use_unapproved: { type: 'boolean', description: 'set true ONLY after the person said you may use generated cards they have not approved (the answer names them when you must ask)' },
      ...GEN_PLACE,
      board: BOARD,
    },
    required: ['what', 'prompt', 'name'],
    mcpOnly: true,
  },
  {
    name: 'plan_prepare_generation_batch',
    description: 'Propose several generations at once, pictures, videos and / or audio, for the person to confirm. Each item is exactly a plan_prepare_generation request (the same prompt syntax, gateway, model, params, roles, select and count, the same checks and the same cost), and nothing is sent: each becomes a proposal card on the board, and the editor opens one review with a tab for each, where the person sends each one by itself, all in one go, or discards them; closing the review keeps the cards to decide later. The answer lists every item as plan_prepare_generation does, with its errors and warnings, its card, and the total cost. Every item says what it makes ("image", "video" or "audio"); a batch may mix both, and videos are paid for and slow, so name the gateway and model per item when mixing (a gateway or model at the top level applies to every item that names none, and must make what that item is). Each item may say where its card goes (in, after, block, frame: as in plan_add_cards); items going to the same place follow one another in order. All items are checked first: if one is wrong, none is shown and the error says which. Top-level gateway, model and params are what every item starts from; an item\'s own values win (params are merged key by key). Use plan_list_generation_models first to pick a gateway, model and valid parameters. THIS CALL WAITS: it returns once the person has confirmed or discarded the request and the generation has ended, saying DONE (with the result files and the card), FAILED (with the error) or CANCELLED (the person did not send it, or stopped it); the person has to act in the editor and generation takes a while (the answer gives an estimate: pictures tens of seconds, videos minutes), so if `wait` seconds pass first it answers STILL IN PROGRESS with ids for plan_wait_generations. Never prepare the same request again while one is still in progress.',
    params: {
      wait: { type: 'integer', minimum: 0, maximum: 7200, description: 'seconds this call may wait for the outcome (default 120, at most 900, unless the editor\'s settings say otherwise; 0 = answer at once and use plan_wait_generations later)' },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 200,
        description: 'the requests, at most 20 unless the editor\'s settings allow another number, in the order of the tabs',
        items: {
          type: 'object',
          properties: {
            what: { type: 'string', enum: ['image', 'video', 'audio'], description: 'what this item makes' },
            prompt: { type: 'string', description: 'the words, with @card / @name / [[Title]] / pasted pictures as in plan_prepare_generation' },
            name: { type: 'string', description: 'what to call the result\'s file: short and telling, letters, numbers, - and _ , e.g. "scene2-shot3-wide" (no extension; a name that is taken gets a few random characters). It is what the file is called on the card, in the footage and on the timeline: always give one' },
            gateway: { type: 'string' },
            model: { type: 'string', description: 'model id (default: the batch\'s, else the one the editor has chosen for the gateway)' },
            params: { type: 'object', description: 'the model\'s parameters by key (aspect_ratio, resolution, size…); only what is set is sent' },
            roles: { type: 'object', additionalProperties: { type: 'string', enum: ['reference', 'first_frame', 'last_frame', 'mask', 'video', 'audio', 'off'] }, description: 'what a reference picture is used as, by its path as it is now (default: reference). A path that is not in the request, or a use the model does not take, is an error' },
            select: { ...IDS, description: 'card ids on the board that @card stands for in this item (default: what is selected in the editor)' },
            count: { type: 'integer', description: 'requests to make from this item, 1–8 unless the editor\'s settings allow another number (default 1); each is paid for' },
            use_unapproved: { type: 'boolean', description: 'set true ONLY after the person said you may use generated cards they have not approved (the answer names them when you must ask)' },
            ...GEN_PLACE,
          },
          required: ['what', 'prompt', 'name'],
        },
      },
      gateway: { type: 'string', description: 'for every item that names none' },
      model: { type: 'string', description: 'for every item that names none' },
      params: { type: 'object', description: 'parameters every item starts from' },
      use_unapproved: { type: 'boolean', description: 'set true ONLY after the person said you may use generated cards they have not approved, for every item (the answer names them when you must ask)' },
      after: { type: 'string', description: 'every item that names no place goes right after this card (id), in order' },
      block: { type: 'string', description: 'every item that names no place goes inside the block of this timeline section (id or title)' },
      board: BOARD,
    },
    required: ['items'],
    mcpOnly: true,
  },
  {
    name: 'plan_wait_generations',
    description: 'Keep waiting for generations you prepared (plan_prepare_generation / plan_prepare_generation_batch) that were still in progress when that call stopped waiting. Give the request ids it listed (or generation ids from plan_list_generations); with none, every request that is still waiting for the person or running. Returns when they have all ended, each DONE (result files, card), FAILED (error) or CANCELLED, or after `wait` seconds with STILL IN PROGRESS, where each stands and how long it is expected to take.',
    params: {
      ids: { type: 'array', items: { type: 'string' }, description: 'request ids (reqN-xxxx) or generation ids' },
      wait: { type: 'integer', minimum: 0, maximum: 7200, description: 'seconds to wait (default 120, at most 900, unless the editor\'s settings say otherwise; 0 = just report where things stand)' },
    },
    readOnly: true,
    mcpOnly: true,
  },
];
