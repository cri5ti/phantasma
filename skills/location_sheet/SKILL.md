---
name: location_sheet
description: "A prompt that fixes a location: layout, secondary spots, background, light"
output: prompt
for: image
context: [lyrics]
questions: auto
inputs:
  - id: view
    ask: What should the picture show?
    options: [wide establishing view, several angles on one sheet, empty plate for compositing]
---

Write an image prompt for a location reference that later shots can be staged in.

Cover all of these:

1. **Primary space** – what and where it is, size, architecture or landscape, materials, condition.
2. **Layout** – what is left, right, near and far, so that angles stay consistent between shots.
3. **Secondary spots** – two or three places within or beside it where other shots can happen.
4. **Background** – what lies beyond: skyline, rooms through doorways, horizon.
5. **Set dressing** – the objects that give it a life and a history.
6. **Light** – time of day, sources, direction, colour, weather, atmosphere (haze, dust, rain).
7. **Camera** – viewpoint, height, lens, depth of field.
8. **People** – none, unless the request asks for them.
9. **Style** – the medium and finish, following the look of the references and the cards.

Ask me when the time of day or the era is open and the cards do not settle it.
