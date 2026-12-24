---
name: character_ref
description: A reference-sheet prompt that fixes how a character looks
output: prompt
for: image
context: [lyrics]
questions: auto
inputs:
  - id: sheet
    ask: What kind of reference?
    options: ["turnaround (front, side, back)", portrait with expressions, full body, in costume on location]
---

Write an image prompt for a character reference sheet that later prompts can lean on to keep this character the same.

Settle every one of these, inventing sensibly where the request leaves room:

1. **Who** – age, build, height, posture, how they carry themselves.
2. **Face** – shape, eyes, brows, nose, mouth, skin, marks; the one feature that makes them recognisable.
3. **Hair** – colour, length, texture, how it falls.
4. **Wardrobe** – each garment with material, colour, fit and wear; shoes; accessories.
5. **Props** – what they carry or are never without.
6. **Sheet layout** – the views asked for, consistent scale, neutral pose, labels not drawn as text.
7. **Background and light** – plain, even, soft light, so nothing contaminates the character (unless a location is asked for).
8. **Style** – the medium and finish, following the look of the references and the cards.

If reference pictures are attached, describe what is in them faithfully and refer to them by their tokens.
Ask me only about things that would change the character's identity.
