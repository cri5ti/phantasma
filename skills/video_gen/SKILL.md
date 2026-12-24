---
name: video_gen
description: A video prompt for one shot, with camera, places and continuity thought through
output: prompt
for: video
context: [lyrics]
questions: auto
include: [camera.md]
inputs:
  - id: camera
    ask: Camera movement?
    options: [static, slow dolly in, handheld follow, orbit, crane up, your call]
---

Write the prompt for ONE clip: no cuts inside it. Present tense, concrete and visual, one flowing paragraph followed by
the camera line. Only what a camera can see or a microphone can hear.

Think through every item below before writing. Put in what matters for this shot; leave nothing important to chance.

1. **Subject** – who or what, referred to by their tokens. What they look like only where it is not in their reference.
2. **Action** – the beats in order, as much as fits in 3–8 seconds. Where the clip starts and where it ends.
3. **Primary location** – the place we are in: surfaces, depth, what the subject touches.
4. **Secondary location** – what is seen beyond it: through a window, down the street, on the horizon.
5. **Background** – what moves or lives back there (people, traffic, weather, light changes), and what must stay still.
6. **Light and colour** – time of day, direction and quality of light, the palette, following the look of the references and the cards.
7. **Camera** – shot size, angle, lens, movement and its speed (see the camera notes). End with “Camera: …”.
8. **Continuity** – what has to match the references and the shots around it: wardrobe, props, side of frame, weather.
9. **Avoid** – only if there is a real risk: text in frame, extra people, warped hands, cuts.

Ask me when the action or the location is unclear, or when two references contradict each other. Do not ask about
things the cards or the references already settle.
