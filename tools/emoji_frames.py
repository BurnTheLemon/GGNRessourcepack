#!/usr/bin/env python3
"""
emoji_frames.py - register an animated emoji strip with the Text Effects pack.

A strip is ONE png with the frames stacked vertically (one frame per row):
    16 x 96 px  = 12 frames of 16x8      64 x 256 px = 4 frames of 64x64

For each strip this tool prints (or writes):
  1. the font provider entries   -> paste into your font json (e.g. zestkit.json)
  2. the _config.glsl line       -> TEXT_FRAMES(R, G, FRAMES, TICKS)
  3. a ready-to-use JSON text component for /tellraw, /title, signs, books ...

SIZE   = --height (how many font pixels tall the emoji is drawn). The png can be any
         resolution; a 64x64 frame with --height 16 is drawn 16 px tall.
SPEED  = --ticks (game ticks per frame, 20 = 1 second) and the tag color --tag.
         Same texture registered again with another --name/--height/--tag gives you
         the same emoji at another size and/or speed.

Examples
  # 12-frame frog, 8 px tall, 10 fps  (this is the setup that already exists)
  python emoji_frames.py rainbowfrog_strip.png --name frog --frames 12 --height 8 \
      --ticks 2 --tag 4E5C --texture minecraft:custom/rainbowfrog_strip.png

  # the same frog big (16 px) and slow (5 ticks/frame), merged into the font + config
  python emoji_frames.py rainbowfrog_strip.png --name frog_big --frames 12 --height 16 \
      --ascent 14 --ticks 5 --tag 4E5D --texture minecraft:custom/rainbowfrog_strip.png \
      --font assets/space/font/zestkit.json --config assets/minecraft/shaders/include/_config.glsl --write
"""
import argparse, json, os, re, sys

try:
    from PIL import Image
except ImportError:
    sys.exit("This tool needs Pillow:  pip install pillow")


def mc_advance(cell, scale):
    """Vanilla bitmap glyph advance: right-most opaque column (1-based) scaled, rounded, +1."""
    w = 0
    px = cell.load()
    for x in range(cell.width):
        if any(px[x, y][3] > 0 for y in range(cell.height)):
            w = x + 1
    if w == 0:
        return 0
    return int(0.5 + w * scale) + 1


def used_codepoints(font):
    used = set()
    for p in font.get("providers", []):
        if p.get("type") == "bitmap":
            for row in p.get("chars", []):
                used.update(ord(ch) for ch in row)
        elif p.get("type") == "space":
            used.update(ord(ch) for ch in p.get("advances", {}))
    return used


def space_chars(font):
    """advance value -> char, for existing space providers."""
    out = {}
    for p in font.get("providers", []):
        if p.get("type") == "space":
            for ch, adv in p.get("advances", {}).items():
                out.setdefault(int(adv), ch)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("strip", help="vertical frame strip png")
    ap.add_argument("--name", required=True, help="label, used in comments only")
    ap.add_argument("--frames", type=int, help="number of frames (default: height / width, i.e. square slices)")
    ap.add_argument("--height", type=float, required=True, help="drawn height in font pixels (the SIZE)")
    ap.add_argument("--ascent", type=int, help="vertical position; default = --height (sits on the baseline)")
    ap.add_argument("--ticks", type=float, default=2.0, help="ticks per frame (the SPEED), default 2")
    ap.add_argument("--tag", required=True, help="tag color first two bytes as hex, e.g. 4E5C (blue = frame index)")
    ap.add_argument("--texture", required=True, help="font 'file' value, e.g. minecraft:custom/foo_strip.png")
    ap.add_argument("--start", help="first codepoint as hex (default: next free after the highest used)")
    ap.add_argument("--font", help="existing font json: avoids codepoint clashes and reuses back-step spaces")
    ap.add_argument("--config", help="_config.glsl: refuse tag clashes; with --write append the entry")
    ap.add_argument("--write", action="store_true", help="write into --font and --config instead of only printing")
    a = ap.parse_args()

    im = Image.open(a.strip).convert("RGBA")
    frames = a.frames or max(1, im.height // im.width)
    if im.height % frames:
        sys.exit(f"image height {im.height} is not divisible by {frames} frames")
    cell_h = im.height // frames
    scale = a.height / cell_h
    ascent = a.ascent if a.ascent is not None else int(a.height)
    if len(a.tag) != 4:
        sys.exit("--tag must be 4 hex digits, e.g. 4E5C")
    R, G = int(a.tag[:2], 16), int(a.tag[2:], 16)
    if frames > 256:
        sys.exit("max 256 frames (the frame index lives in one color byte)")

    font = {"providers": []}
    if a.font and os.path.exists(a.font):
        with open(a.font, encoding="utf-8") as f:
            font = json.load(f)
    used = used_codepoints(font)
    nxt = int(a.start, 16) if a.start else (max([c for c in used if 0xE000 <= c <= 0xF8FF], default=0xDFFF) + 1)

    def alloc(n):
        nonlocal nxt
        out = []
        while len(out) < n:
            if nxt > 0xF8FF:
                sys.exit("ran out of private-use codepoints (E000-F8FF)")
            if nxt not in used:
                out.append(nxt)
                used.add(nxt)
            nxt += 1
        return out

    # clash check for the tag
    if a.config and os.path.exists(a.config):
        cfg = open(a.config, encoding="utf-8").read()
        if re.search(r"TEXT_FRAMES(?:_PHASE)?\(\s*0x%02X\s*,\s*0x%02X\s*," % (R, G), cfg, re.I):
            sys.exit(f"tag {a.tag.upper()} is already used in {a.config}; pick another --tag")

    # per-frame advances (what vanilla will use) -> per-frame back-step spaces
    advs = []
    for i in range(frames):
        cell = im.crop((0, i * cell_h, im.width, (i + 1) * cell_h))
        advs.append(mc_advance(cell, scale))
    if 0 in advs:
        print(f"WARNING: frame(s) {[i for i, v in enumerate(advs) if v == 0]} are fully transparent; "
              f"vanilla drops empty glyphs, so those frames will not render.", file=sys.stderr)
    if len(set(advs)) > 1:
        print(f"NOTE: frame advances differ {sorted(set(advs))} (frames have different opaque widths). "
              f"Per-frame back-steps are generated; text after the emoji follows the LAST frame's width.",
              file=sys.stderr)

    chars = [chr(c) for c in alloc(frames)]
    have_space = space_chars(font)
    new_space = {}
    back = {}   # advance -> char that steps back by exactly that advance
    for adv in sorted(set(v for v in advs[:-1] if v > 0)):
        ch = have_space.get(-adv)          # reuse an existing back-step if the font has one
        if ch is None:
            ch = chr(alloc(1)[0])
            new_space[ch] = -adv
        back[adv] = ch

    providers = [{
        "type": "bitmap",
        "file": a.texture,
        "ascent": ascent,
        "height": int(a.height) if float(a.height).is_integer() else a.height,
        "chars": chars,
    }]
    if new_space:
        providers.append({"type": "space", "advances": new_space})

    # text component: frame glyphs stacked on one spot, blue = frame index
    parts = []
    for i, ch in enumerate(chars):
        txt = ch + (back[advs[i]] if i < frames - 1 and advs[i] > 0 else "")
        parts.append({"text": txt, "color": "#%02X%02X%02X" % (R, G, i)})
    component = json.dumps(parts, ensure_ascii=True, separators=(",", ":"))

    cfg_line = (f"// {a.name}: tags #{R:02X}{G:02X}00 .. #{R:02X}{G:02X}{frames-1:02X}, {frames} frames, "
                f"{a.ticks:g} ticks each ({20/a.ticks:g} fps), {a.height:g}px tall\n"
                f"TEXT_FRAMES(0x{R:02X}, 0x{G:02X}, {frames}, {a.ticks:g}) {{\n}}\n")

    loop = 24000 / (frames * a.ticks)
    if abs(loop - round(loop)) > 1e-6:
        print(f"NOTE: {frames} frames x {a.ticks:g} ticks does not divide 24000, so this animation will "
              f"hiccup once when the game clock wraps (every 20 min). Harmless, but {frames} x {a.ticks:g} "
              f"-> pick ticks so the product divides 24000 for a seamless loop.", file=sys.stderr)

    if a.write:
        if not (a.font and a.config):
            sys.exit("--write needs --font and --config")
        font.setdefault("providers", []).extend(providers)
        with open(a.font, "w", encoding="utf-8") as f:
            json.dump(font, f, indent=4, ensure_ascii=False)
        with open(a.config, "a", encoding="utf-8", newline="") as f:
            f.write("\n" + cfg_line.replace("\n", "\r\n" if "\r\n" in open(a.config, newline="", encoding="utf-8").read() else "\n"))
        print(f"wrote {len(providers)} provider(s) to {a.font} and a TEXT_FRAMES entry to {a.config}", file=sys.stderr)

    print("=== 1. font providers (add to your font json) ===")
    print(json.dumps(providers, indent=4, ensure_ascii=True))
    print("\n=== 2. _config.glsl ===")
    print(cfg_line)
    print("=== 3. text component ===")
    print(component)
    print("\n=== 4. example ===")
    print('/tellraw @a ["Look: ",%s," !"]' % component)


if __name__ == "__main__":
    main()
