# Third-Party Licenses & Asset Attribution

`agy-aether` is licensed under the **MIT License** and maintains zero third-party runtime dependencies (`package.json` `dependencies: {}`).

## Built-in Mascot Sprites (`src/shared/mascot-sprites.ts`)

All 12 built-in pixel mascots (`crab`, `cat`, `whale`, `dragon`, `dog`, `fox`, `duck`, `cockatiel`, `slime`, `bot`, `turtle`, `bunny`) are **original pixel-art matrices authored directly for `agy-aether`** and released under this repository's MIT License.

- Archetype inspiration: classic desktop-pet character styles popularized by MIT-licensed open-source projects such as [`vscode-pets`](https://github.com/tonybaloney/vscode-pets) (MIT License).
- Clean-room policy: no GPL-3.0 source code or unattributed third-party artwork is copied or bundled into `agy-aether`.

## Local User Custom Mascot Packs (`mascots/`)

Users may place custom PNG Sprite Sheet or animated GIF/WebP packs in their local data directory (`~/.gemini/antigravity/sidecar_data/agy-aether/mascots/`). Those local user-supplied files are loaded solely at runtime on the user's machine and are never bundled with or redistributed by `agy-aether`.
