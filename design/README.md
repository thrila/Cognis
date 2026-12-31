# Design sources

- `web/public/og.png`, the card shown for a shared link, has been a picture of the front page at 1200×630 since 2026-12-30.
  Do not draw it from `social-card.html`, which is the older design:

- `social-card.html` was the source of `web/public/og.png`, the 1200×630 card that social sites
  show for a shared link (`og:image` and `twitter:image` in `web/index.html`). After changing
  it, render it again with headless Chrome:

  ```
  chrome --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1200,630 --screenshot=web/public/og.png design/social-card.html
  ```

- `record-demo.mjs` records the demo video against a local `wrangler dev` (never the live
  site). It drives headless Chrome over the DevTools protocol, signs in with a development key,
  has an agent build and run a strategy over MCP, and writes `demo.mp4` and `cues.json` (the
  time each scene starts). `demo-card.html` is its title and end card.

  ```
  node design/record-demo.mjs <out-dir>
  ```

- `demo-music.py` writes the video's original score (synth bass, square-wave arpeggio, blips on
  each caption, a falling sweep at the rug), timed to `cues.json`. Then mux it in:

  ```
  python -I design/demo-music.py <out-dir>/cues.json <seconds> <out-dir>/score.wav
  ffmpeg -i <out-dir>/demo.mp4 -i <out-dir>/score.wav -c:v copy -c:a aac -b:a 192k -shortest design/out/cognis-demo.mp4
  ```

  `design/out/` is git-ignored; the video is too large to keep in history.

- `paper/build.mjs` writes the lite paper (`paper/litepaper.html`) and prints it to a PDF with headless
  Chrome. Its landscape comes from the same 144 tests as the front page. What it calls "Today" must be true
  of the live site: check that list before sending it on.

  ```
  node design/paper/build.mjs web/public/cognis-lite-paper.pdf
  ```
