# NoirStark · 6 logo prompts (Higgsfield · Recraft V4.1, --model_type vector, 1:1)

Base (prepend to each): Flat vector logo mark, no text, no letters, centered with generous negative space on a solid very dark navy background (#050512). Palette only: bright navy blue (#1E1E80) that clearly stands out from the background, coral (#EC796B), and soft white (#EDEBF5). Premium fintech brand identity, Swiss precision.

1. A perfectly round solid disc in bright navy blue with a hairline soft white outline so it separates cleanly from the dark background, and one thin coral crescent of light hugging its lower right rim like a new moon.
2. A solid bright navy blue disc with a thin coral crescent on its lower right rim, and a single small soft white dot slightly off centre inside the disc, the only point you can see in the pool.
3. An eclipse: a full coral disc sitting behind a bright navy blue disc of the same size, offset down and to the right, so a thick coral crescent shows along the lower right edge.
4. A sphere drawn entirely from a regular grid of tiny soft white dots that fade toward its edges, suggesting a globe of hidden points, with one thin coral arc of light along its right rim.
5. A geometric monogram of the letter N built from two thick vertical bars in bright navy blue with a soft white hairline edge, joined by a diagonal that is a thin coral crescent curve instead of a straight stroke.
6. A bright navy blue disc enclosed by a thin coral ring with a small clean gap in the ring at the lower right, like a seal about to close; a hairline soft white edge on the disc.

Run (2.5 credits each at 1k):
higgsfield generate create recraft_v4_1 --model_type vector --aspect_ratio 1:1 --resolution 1k --prompt "<base> <variant>" --wait

## Dissolving point sphere · 4 Higgsfield versions (blocked 2026-12-06: grace_daily_limit_reached)

Reference image: brand/logo-D5.png (pass with --image on gpt_image_2 / nano_banana_2). Base: "Logo mark made only of round dots, no text, no lines, no outlines. A sphere drawn as a regular grid of dots in bright indigo blue (#4A4AD0 centre → #2A2A96 edge) on a solid very dark navy background (#050512). Flat vector, premium fintech identity, centered, generous negative space."

1. Ordered halftone dissolve toward the lower right with a short sparse trail of tiny dots along the diagonal.
2. The dissolve as a clean straight edge: the lower-right third of the sphere is cut away and its dots drift off as particles.
3. The sphere intact, but the dots along the lower-right rim lift off one grid step outward, as if peeling away.
4. Only the dissolve: a quarter of the sphere remains at the upper left, the rest is a fading cloud of ever-smaller dots along the diagonal.

higgsfield generate create recraft_v4_1 --model_type vector --aspect_ratio 1:1 --resolution 1k --prompt "<base> <variant>" --wait
