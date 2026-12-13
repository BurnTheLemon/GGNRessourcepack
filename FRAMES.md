# Animated emojis (frame animation)

Adds flipbook-style animated emojis to Text Effects. Any strip of frames works, at any
frame size, any on-screen size and any speed. It uses the same system as every other effect:
**a text color is the trigger, `_config.glsl` defines what it does.**

## How it works

* Every frame is its own font glyph (one row of the strip = one char).
* All frames of one emoji are written **on the same spot** (a negative-advance space steps the
  cursor back after each frame).
* Each frame is tagged with a color `#RRGGBB`: **R,G = which animation, B = frame index** (0, 1, 2 ...).
* The shader reads the clock and collapses every quad except the current frame.
  Speed, frame count and phase come from the config line, not from the text.

## Add an emoji (3 steps)

1. Put the strip in `textures/custom/` (frames stacked vertically; `64x256` = 4 frames of `64x64`).
2. Run the helper, it prints/writes the font entries, config line and a ready-made text component:

   ```
   node tools/emoji_frames.js my_strip.png --name myemoji --frames 4 --height 16 --ticks 5 \
       --tag 4E60 --texture minecraft:custom/my_strip.png \
       --font assets/space/font/zestkit.json --config assets/minecraft/shaders/include/_config.glsl --write
   ```
   (drop `--write` to only print). Plain Node.js, no packages to install.
3. Use the printed component in `/tellraw`, `/title`, signs, text displays, books ...

## Size

Size is the font entry's `height` (`--height`), not the texture resolution: a 64x64 frame with
`height 16` is drawn 16 px tall. `ascent` moves it up/down. Want the same emoji in several sizes?
Run the tool again with another `--name`, `--height` and `--tag` pointing to the same texture.

## Speed

`TEXT_FRAMES(R, G, FRAMES, TICKS_PER_FRAME)` in `_config.glsl`: 20 ticks = 1 second, bigger = slower.
Same glyph chars with another tag = another speed:

```glsl
TEXT_FRAMES(0x4E, 0x5C, 12, 2.0) { }   // frog, 10 fps   (text colored #4E5C00..#4E5C0B)
TEXT_FRAMES(0x4E, 0x5D, 12, 1.0) { }   // frog, 20 fps   (#4E5D00..#4E5D0B)
TEXT_FRAMES(0x4E, 0x5E, 12, 8.0) { }   // frog, 2.5 fps  (#4E5E00..#4E5E0B)
```
(For speed-only variants you just retag the same frame chars; the tool prints the component for you.)

## Combining with other effects

The block body accepts normal effects; the emoji bobs, shakes, pulses ...
```glsl
TEXT_FRAMES(0x4E, 0x5F, 12, 2.0) { apply_bouncy(); }
TEXT_FRAMES_PHASE(0x4E, 0x61, 12, 2.0, 6.0) { }   // starts 6 frames in (desync two emojis)
```
Emojis are drawn untinted; call `apply_color(...)` inside the block to tint.

## Notes / limits

* Max 256 frames per animation. Tag bytes R,G must not collide with other trigger colors.
* Shadows are hidden (a shadow color cannot carry the frame index).
* The game clock wraps every 24000 ticks (20 min). If `FRAMES x TICKS` divides 24000 (12x2, 4x5 ...)
  the loop is seamless, otherwise it hiccups once per wrap.
* Don't combine with the fragment-side effects (outline, neon, hatch, chromatic, extrude, noise,
  liquid, water, split): they assume the default 256 px font atlas, not custom textures.
* If frames have different opaque widths the tool warns and uses a per-frame back-step.
* Works in GUI/chat and in world text (text displays, signs).

## What changed in the pack

`defaults.glsl` (FRAMES_*), `text_effects_api.glsl` (`apply_frames`, `flagFrames`),
`apply_effect.glsl` (Phase 1b hides non-current frames), `text_effects_utils.glsl`
(`TEXT_FRAMES` macros) in the base pack and in each version overlay that carries those files;
`_config.glsl` gets the frog entry. Nothing else is touched.
