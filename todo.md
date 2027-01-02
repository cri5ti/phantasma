done
- how to get agent to loop and wait for tool results?
 - generation places cards randomly

 - generating in another board fails

 - layouts are messy 

 - audio wave editor - we got some support in daw .. but would like a much more precise editor with a few waveform tools,.. ability to zoom in much more precisely, make cuts, copy / paste adjust levels on a curve .. non destructive first until you bake it; .. this is a separate editor from daw as you double click either a daw clip or select a bit of audio on the timeline and pick that .. or the full audio clip .. but has a dedicated space for this ..  


---------------------
 
 - audio master volume level slider; audio levels indicator - toggleable

 - approvals, rejections
    - now approval moves item from plan to footage; stop doing that as that affects footage.. we just want to give indication that we like this, or we don't.
    - the adding to footage should be a separate operation, though agents are doing that now.
    - agents over mcp should confirm before starting to use references that are not approved
    - allow bulk approval/rejection

- every time a new shot is added we seem to do a full media scan.. which gets longer and longer the more assets we have.
let's optimize this to only add


----


Planner nodes;


let's refactor how cards get organized;



initial cards can be placed on the board anywhere

once a card is placed, several relational widgets show to connect cards next to it: n/s/e/w on any direction places a card on that side and that relation is maintained through the layout. 



----


in script mode, markdown pages (location, chars, pages. etc) should be markdown editors


---

Script editor:
 - when time mode is pressed (where we see timing on the left side), allow clicking those to manually specify the time
 - by default descriptiove paragraphs (non dialogs) have 0:00 time, but you can click to specify a time for it ; at that point that time block shows in the storyboard.
 - add a new column "action" in storyboard
 - allow double clicking or click and drag to create an action label; this is just a plain text that will render in the preview window center screen .. and can be used to add visual cues, like "hallway scene" / "he stands up" .. etc. 
 - these show in the editor / editable as well, just like the dialogs


 ---



Storyboard:
 - rename "Picture" column => "Preview"

 - on click, we now have a "Generate"

 - add an Insert > menu with options: 
   - "Generate"
   - "3D Scene" 
   - "Composition" 
   (last 2 have a dialog to select from available items)

Compositions and 3d scenes have fixed duration / cannot be resized. 
If scene doesn't have a duration, the scene will get the duration from the 3d scene or composition - and adjust itself if in the future that changes


---


POC

can we right click on points to:
 - clear the manual position / mark as free - this will try to resolve it based on any other constraints
 - on a joint point, shared between 2 features, give the option to split apart
 - allow selecting multiple points
 - then offer to join 2 selected points  (opposite of split)
- allow setting colors on objects/features


could we define a plane where corners are not precise? 
e.g. it's common on a wall to only see one corner, but I'd like to still define where the edges go, but without specifying the end point, as that's out of view .. 
so we're not defining a full quad, but just a corner and planes ..  
maybe we could still define it as a quad first, but then mark the non visible lines as something .. what's a good term for this?


we now can select points and objects
can we add:
extrude option as a right click on faces to create a shape
select an edge and add extrude
select features and say make coplanar 
select 2 edges and say perpendicular


----


add a button bar to chose what features get selectable:
 - all: current mode
 - objects
 - faces
 - edges
 - points
 use icons only