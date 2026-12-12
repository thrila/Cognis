# Design sources

- `social-card.html` is the source of `web/public/og.png`, the 1200×630 card that social sites
  show for a shared link (`og:image` and `twitter:image` in `web/index.html`). After changing
  it, render it again with headless Chrome:

  ```
  chrome --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1200,630 --screenshot=web/public/og.png design/social-card.html
  ```
