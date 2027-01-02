<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="logo_white.svg">
    <img src="logo_black.svg" alt="phantasma" width="300">
  </picture>
</p>

# Documentation

User documentation for phantasma, one page per feature. The [README](../README.md) gives the overview. Implementation notes
are in [design/](../design/).

## Setup

- [Getting started](getting-started.md): requirements, installation, project folders, API keys, local AI tools, command line
- [Project manager](project-manager.md): listing, filtering, creating and opening projects; the status page (versions,
  AI services and keys, models, Python, programs)
- [Interface](interface.md): top bar, view menu, panels, save state
- [Settings](settings.md): every page of the Settings dialog; project settings and settings for every project; `.env` files

## Stages

- [Plan](plan.md): boards of cards, frames, pages, folding, what is new, an outline, a timeline of sections, an AI that can act on the plan
  - [Generation](generate.md): text, picture and video generation from cards
  - [Skills](skills.md): reusable prompt-writing instructions
- [Lyrics](lyrics.md): sheet, bar timeline, analysis, word timing, AI chat, export
- [Script](script.md): a story or screenplay in Fountain, scenes with their own ids, characters and places, versions, a notes board
- [DAW](daw.md): stems, blocks, mixing, effects, mix to video
- [Wave](wave.md): one block or the song edited down to the sample, volume curve, bake
- [3D](3d.md): a Blender scene seen through its cameras, with a timeline to scrub through it
- [POC](poc.md): a 3D scene worked out from reference pictures, blocked with shapes and seen from new cameras (experimental)
- [Media](media.md): library, tile splitting
- [Edit](edit.md): player, comparing and matching shots, scopes, timeline, tracks, clips, inspector, clip templates, tempo map, masks, analyzers
  - [Animation](animation.md): keyframes, dopesheet, graph, easings, audio modulation
  - [Transitions](transitions.md): cross fades, smooth cut, shader transitions, timing
  - [Effects](effects.md): colour correction, match shot, replace colour, edge blur, sharpen, motion blur, handheld camera, motion track,
    screen pin, shader effects
  - [Green screen](green-screen.md)
  - [Generators](generators.md): visualizers, particles, text, lyrics, trails, fills
  - [HTML animations](html.md): web pages as clips, with a player, exact framing and pixel density
  - [Morphing](morphing.md): point meshes, layers, mattes, flow
  - [Time remapping](time-remap.md): speed, holds, reverse, optical flow
  - [Compositions](compositions.md): nesting, a size and frame rate of their own (shorts), FCPXML import / export
  - [Camera, 3D and character layers](camera-and-3d.md): camera, transform handles, 3D cards, rigs, mesh deform
- [Render](render.md): quality presets, ranges, output, export to DaVinci Resolve
- [History](history.md): actions and snapshots

## Reference

- [Keyboard shortcuts](shortcuts.md)
- [Shaders](shaders.md): library, file format, uniforms
- [Script generators](script-generators.md): JavaScript generators with parameters and data files
- [Files and formats](files.md): project folder, parameter encoding, code layout

## Screenshots

The screenshots of the editor, the Plan boards, Media, colour and compositions show *I Missed My Train on Purpose*, a music video in
five cities made with phantasma: a 3:32 song, a plan board for each city, a cut of about a hundred generated clips and five vertical shorts. The
people in it are generated. The Lyrics, DAW and Render screenshots, and some of the others, show *Terrible Liar*, the project behind [the music video of the same name](https://www.youtube.com/watch?v=cJEneNS0T2Y):
a 3:52 song with twelve audio tracks, a lyric sheet, plan boards and a composition of 23 generated clips. The pictures and clips
were generated for that video. The older Edit, Effects, Morph and Generation screenshots show a demo project, Paper Lanterns, a
2:20 song with synthesised audio and pictures generated locally for these pages. None of these projects is part of the repository.
