# POC: a 3D scene from pictures

[Documentation](README.md)

An experiment. You mark flat things, boxes and lengths on reference pictures of a place, and the stage works out the camera
that took each picture and the size and position of what you marked. Then you block the scene with simple shapes and look at it
from new cameras. One picture is enough to start. Blender is not needed.

The stage is not in the top bar until you turn it on: the **▾** after the stages lists **POC**.

## A first scene

1. **New scene**, then choose pictures: from the Plan's boards, the script's location pages, the footage or your computer. You
   can also drop or paste them on the stage.
2. Press **B** for a cuboid (a desk, a cabinet, a book): click the four corners of any face you can see, then pull a corner or an
   edge of that face out along its depth. The other faces follow in perspective. Then drag any hollow corner that
   is off to where the picture has it. Or press **P** and click the four corners of something flat with right angles: a wall, a window, a
   screen. **X** skips a corner that is hidden.
3. The camera is solved at once. The 3D view shows the shape with the picture on it.
4. Select the shape and type the real length of one of its sides. Until then every size is a guess.

Corners go around, in either direction. While drawing, **Ctrl+Z** takes back one corner and **Ctrl+Shift+Z** puts it again; undoing a
finished shape goes back to its last corner. A magnifier follows the pointer (its cross is black over light places and white over dark ones), and a pinch zooms the picture at the pointer, up to 6400 % (one of its pixels then
is 64 on the screen; **F** fits it again). A corner can be moved at any
time; the scene solves as it goes. Let go on another corner with **Alt** to make the two one point.

## Moving things and the view

Drag a corner, a shape in a side view, or an object to move it; it need not be selected first. Where nothing can be moved, a drag draws a rectangle
and selects what is in it. Hold **⌘** (or **Ctrl**) to move the view instead: it goes with the pointer, with no button pressed, whatever is under it, until you let the key go or click.

The pointer says what is about to happen:

| Pointer | What it means |
|---|---|
| Crosshair | a click selects or places here; a drag draws a rectangle around things to select. With a small plus (**Shift**): added to what is selected |
| Open hand, closed hand | a drag moves this, or the view while ⌘ is held; it is held |
| Arrow around a dot | the camera goes around a point |
| Dot over a bent arrow | the camera turns where it stands |
| Pointing finger | a click opens the picture of this camera |
| Barred circle | this tool does nothing here |

In the 3D view, and for a picture's camera with **C**, the keys move the camera instead: hold **⌘** to orbit, **Shift+drag** to pan, hold **Alt** to turn in place.
**Shift** with ⌘ or Alt is ten times finer. Objects are moved there by dragging them or their handles; marked shapes stay where they are. Double-click a surface to orbit about that point.

On a trackpad, two fingers move the view and a pinch zooms it. With a mouse the wheel moves it, **⌘ / Ctrl + wheel** zooms, and dragging with the right button
or with Space held moves it too. **Alt + wheel** changes the lens in the 3D view.

## What gives a good camera

- Shapes seen in perspective, from the side. A wall seen straight on says nothing about the lens.
- Two directions: a desk and a wall beside it, or a cuboid.
- Real corners. Where the picture cuts a wall or a window off, its edge is not a corner of anything: say that those points are [out of view](#points-out-of-view).
- Shapes that touch. A shape that nothing ties to the rest is at a guessed distance, and the side panel says so. **Stands on** and
  **Lies in** tie it to the floor or to another shape's face; so does a typed length, or marking it on a second picture. Or put it where it is by eye, [from above](#corrections-from-the-side).

A shape is taken to be **square to the room** (its sides run along the same directions as the others). Turn that off for a chair
or a screen that stands at an angle. A cuboid that plainly stands at an angle is taken as turned when it is drawn; if the 3D view shows one
lying on its side, **Stand it another way** in its panel puts the next side up. **Right angles** can be turned off for a plane that has none.

## Points out of view

Often only one or two corners of a wall can be seen, and its edges run out of the picture. Mark all four corners all the same, the ones you cannot see too.
Then right-click those and say what their marks are worth:

- **Point out of view – along direction**: the mark lies on the edge that runs out of view, somewhere past the picture's border. It says which way the edge runs,
  not where it ends. Two edges can lead to a corner: the one that starts at a corner you see is taken, and the buttons under the option choose another.
  Point at one to see which edge it is.
- **Point out of view – no direction**: the mark says nothing. The rest of the scene says where the corner is.

Choose the option again to have the point back in view. Several corners can be done at once: select them with **Shift+click** or drag a rectangle around them. It works for the corners of
cuboids too, and it is said for one picture only: another picture may show the same corner.

A point out of view is hollow. Where nothing says how far a plane reaches, its side there is dotted, or has no line in the 3D view: the plane runs on past it.
Right-click a side and choose **Open side** to say this of both its corners at once; the plane's panel has a button for each side. At least one side has to be seen, and
such a plane cannot become a cuboid, as its size is not known.

When the picture's border cuts planes off, or a corner is marked where an edge only leaves the picture, and that bends the scene, **To look at** offers to put it right for you. If corners you put by hand hold
the scene in that shape, it offers to free them at the same time.

## The right-click menu

Right-click a corner, a side, a face or an object, in any view or in the lists at the side, for what can be done with it (on a Mac, Ctrl+click works too). The
side panel has the same buttons. What cannot be done now is grey and says why.

What a click will select lights up in cyan, with its name, as the pointer goes over it: a corner first, then a side, then the face or object. What is selected is magenta.

- **Shift+click** adds to the selection, or takes out of it. Faces, sides and corners can be selected together, to say how they lie.
- **A drag over nothing** selects all corners inside a rectangle, in any view. On a picture and in the side views **Shift+drag** starts one anywhere and adds them to what is already selected.
- **What can be selected**: the five icons beside **Select** (or **Shift+1** to **Shift+5**) choose between anything, objects, faces, sides and points. With one kind chosen, only that kind lights up,
  can be clicked, dragged or right-clicked, and a rectangle selects only those. What is selected already stays, so you can pick a side as a side and then, with **Shift+click**, a point to go with it.

**Corners**

- **Point out of view**, along a direction or with none: see [above](#points-out-of-view).
- **Let the scene place it** clears where the corner was put by hand. The rest of the scene says where it is, and the picture shows it hollow. A plane needs three marked
  corners and a cuboid four, so the last of those cannot be cleared.
- **Split apart**: a corner that several shapes share becomes one for each. They lie on each other until you move one.
- **Join them into one corner**, with two or more corners selected: the opposite. The corner is where the last one you picked is. Two corners of one shape cannot be joined.

**Points on a side**

- A side → **Add a point here**: a new point that stays on this side, for a place that is easy to find again but is no corner: where a cable crosses the desk's edge, where a shelf meets a wall. Drag it and it slides along.
  Mark it on another picture as well, and it helps to find that picture's camera the way a corner does. That is worth most where two pictures share few corners.
- From the lists at the side the option is **Add a point on it**, and the point starts in the middle.
- A length can be measured to such a point, and typing it says where on the side the point is.
- **Delete** takes the point off every picture. When the side goes, so does the point.

**Extruding**: choose it, move the pointer to pull, then click (**Esc** gives up).

- A face → **Extrude a cuboid**: a marked cuboid that shares the face's corners, so it helps the solver. It has to stand upright.
- A face → **Extrude an object**: a block that stands free, to move, turn and copy. This works on any face, of an object as well.
- A side → **Extrude a plane**: a plane that shares this side, up, down or sideways, whichever way you pull.

**Saying how things lie**: the scene is solved so that it is true, and the panel lists it under **You said**. Choose it again to take it back.

- **Make coplanar** puts things in one plane. Select a face and, with **Shift+click**, what lies in its plane, in any order:
  - a corner: a desk's corner that touches the wall;
  - a side: the edge of a desk that runs along the wall;
  - another face: a picture on the wall. With several faces, the first says which plane it is. For a cuboid, click the face you mean.

  The plane goes on past the face's edges, so the two do not have to touch. This also says how far away a thing is when nothing else does, and where a side that is out of view ends.
- **Make coincident**, with a side and one or more corners or points: they lie on the line of that side, also past its ends. A corner of a rug that lies along the wall's foot is one. With two sides and a point, the point is where they cross.
- **Make perpendicular**, with two sides: they are at right angles.
- **Make parallel**, with two or more sides.

When the marks do not agree with one of these, **To look at** says so.

**Colours**: every shape and object has an automatic colour of its own. Turn the picture on the surfaces off (**T**) to see them: in all views and in the lists, so it is easy to tell which
is which. A thing keeps its colour when others are added or deleted. To choose one yourself, for one or several at once, use the row of swatches; that colour shows with the picture on as well. The first
swatch goes back to the automatic one.

## Edges that curve

A wide lens bows straight edges outwards, most near the picture's border. When a long edge curves away from its line, select the shape and
drag the line (or the diamond on it) onto the edge, at any place where you can see it. That one place says how the lens bends, so every line,
face and object over this picture curves with it, and the solver counts with it: the lens and the sizes come out better too.

- A long edge near the border says the most. One through the middle of the picture does not bend, so it cannot be pulled.
- Pull more than one line and the lens is fitted to all of them. A line that does not quite agree shows how far off it is.
- The picture's panel shows the **Bulge**: how far the picture's corners are drawn in. It can be typed; the lock leaves it to the pulled lines again.
- To let a pulled line go, click its diamond and press **Delete**.

New cameras have no bulge.

## Corrections from the side

One picture says on which line of sight a thing lies, not how far along it: a small monitor near the camera and a large one far away look the same.
**4** opens three views: the picture, the 3D view, and under it the scene from one side. The buttons there (or **4** again) switch between top,
front, left, right, back and bottom. The front is the side the pictures were taken from.

- **Drag a shape**: it moves, with what stands on it or lies in it. Nothing else does, and it stays there: moving another thing or solving again leaves it alone.
- **Near its line of sight it catches on it**. There a shape whose distance is open grows with the distance, and the picture keeps fitting. One whose distance
  is known (by a length, or by what it stands on or shares corners with) catches on the place the scene solved for it. **Alt** switches the catching off.
- **Moved by hand** in its panel says how far it is from its solved place, which the picture and the side view show dashed. **Back** puts it there again.
- Its panel shows the distance under **From the camera**: type it, or click the lock to leave it to the solver again.
- **Click one of its corners** (the dots), **then drag it**: this corner is really here. It keeps to its line of sight, and the shape and the camera are solved to it, so the
  lens changes and the lines you see turn with it. Everything solved from that camera changes too. With the camera held only the corners of a tilted plane can move this way. A ring marks such a corner; **Let it go** in its panel frees it.
- **Alt while a corner moves**: off its line, anywhere in the view. Its mark on the picture goes along.

A shape that stands on something is not lifted by a small move up in a view from the side; pull further, or hold **Alt**. A shape that shared corners with the
one it stands on gets corners of its own when it is moved away.

Objects, new cameras (drag the camera, or its ring for where it looks) and, with **C**, the picture's camera can be moved in these views
too, and **M**, **O** and **L** work in them.

## Lengths

**M** measures from corner to corner, or between two places on a solved surface. A length is read off the scene until you type one: then
it is set (a closed lock) and the scene is solved to it. Click the lock to let it go. Lengths that cannot all be true are listed, and when one of them is to blame **To look at** offers to clear it.

## While it solves

Most changes are solved at once. When a scene has to be worked out from nothing, or when a corner that was far off is put right, a panel over the stage shows how far it is; **Stop**
(or **Esc**) keeps your change without solving it, and **Solve** goes on later. What would help is looked for in the background.

## Several pictures

Add another picture, select a shape and press **Mark it on this picture**: a card shows each corner on the other picture, and you
click the same one here. The points on its sides are asked for after its corners. Each picture that shares shapes with the others gets its own camera. A picture whose marks fit nowhere, because they are on other
corners or it shows another place, is left without one instead of bending the rest, and says so.

The small view on the card shows where the corner is on the other picture. Drag it to look around, pinch or **⌘ / Ctrl + wheel** to zoom, and double-click to go back to the corner. All the shape's corners are in it, with their numbers:

- a filled one is marked there;
- a hollow one is out of view, beyond the picture's edge or not marked there, and is drawn where the scene has it. The view says which it is;
- an arrow at the border points to the corner when you have moved it out of sight.

When several other pictures have the shape, **‹ ›** goes through them.

AI-made angles of one place rarely agree. The stage shows where:

- Each mark is green, orange or red by how far it is from where the scene puts it, with a line to that place.
- A shape's panel lists the size it would have by each picture alone.
- **To look at** lists what would help most: a corner that is off, a shape one picture drew differently, a shape that looks turned. Each
  has a button that applies it, and undo takes it back.

A mark, or a shape on one picture, can be **ignored**. A picture can **lead** (the others follow it), count less, or be left out.

## Adjusting a camera

**C** moves the picture's camera by hand while the scene is drawn over the picture: hold ⌘ / Ctrl to go around, Shift+drag to pan,
hold Alt (or just drag) to turn in place, pinch for nearer and farther, Alt+wheel for the lens. The numbers can be typed or dragged in the side panel. The
camera is then held where you put it. **Solve around it** solves the shapes for that camera; **Release the camera** gives it back to the solver.
Typing only a lens holds the lens and leaves the rest to the solver.

## Blocking

**O** drags a box and **L** clicks a polygon, on the surface under the pointer, in the picture or in the 3D view; then move and click for
the height. Objects move, turn and scale with handles (**G**, **R**, **S**) or numbers.

**Make an object** turns a marked shape into one. The object takes the shape's place; its marks go on helping to find the camera. **Make it a cuboid again**
(or a plane) in its panel brings the shape back where the scene has it. Deleting the object deletes the shape too.

**Stands on**, in an object's panel, puts it on the floor, on a level surface, or on another object. It goes along when that is moved. Lifting it off in a view from the side clears it.

- **Copy** makes an object with a shape of its own.
- **Instance** adds another of the same shape: changing the shape's size changes them all. Position, turn, scale and colour stay its own.
- **It is in the pictures**: turn it off for something new. It keeps its plain colour, and does not hide what the picture saw behind it.

## New cameras

**N** makes a camera where the 3D view is and looks through it; move about to frame the shot. **Copy picture** puts what it sees on the clipboard at the
project's size, ready to paste on a Plan board as the reference for a new angle. The button beside it saves the picture to `ideas/`.
With the picture on the surfaces (**T**), it carries the open reference picture too; parts that picture did not see stay plain.

The list of cameras starts with the ones worked out from the pictures, with their lens. Click one to look through it. Right-click a camera, in the list or in
a view, for what can be done with it: make a new camera from one that was worked out, copy what a camera of yours sees, or delete it. A camera that was worked out belongs to its picture, so
deleting it takes the picture out of the scene, with its marks.

## Limits

- The middle of a picture is taken as its lens's axis: a cropped picture solves less well. A lens bends by one number, the same all around: a
  fisheye, or an edge that waves, is not matched exactly.
- Only straight-edged things can be marked.
- Cameras made here are not used by the other stages yet, other than as pictures.

Everything is kept in the project file. Keys: [Keyboard shortcuts](shortcuts.md#poc).
