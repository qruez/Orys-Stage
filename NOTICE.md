# Notices

## Orys Stage

Copyright (C) 2026 Orys Stage contributors

This program is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version. See [LICENSE](LICENSE).

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
General Public License for more details.

### Additional permission under GNU GPL version 3 section 7

If you modify this Program, or any covered work, by linking or combining it with the GSAP
animation library (or a modified version of that library), containing parts covered by the terms
of the GSAP Standard "No Charge" License, the licensors of this Program grant you additional
permission to convey the resulting work. Corresponding Source for a non-source form of such a
combination shall not include the source code for the parts of GSAP used as well as that of the
covered work.

## What each license covers

| Part | License |
|---|---|
| Source code (everything not listed below) | GPL-3.0-or-later, see [LICENSE](LICENSE) |
| Scene media: `public/scenes/**`, `assets-src/**` (videos, 3D models, images) | CC BY-SA 4.0, see [LICENSE-ASSETS](LICENSE-ASSETS) |
| Orys logo and app icons: `src-tauri/icons/**` | All rights reserved. Not licensed for reuse, also not in forks. |
| Anurati font: `src/fonts/Anurati-Regular.otf` | Redistributed under a license held by the project maintainer. Not covered by the GPL or CC BY-SA; do not reuse it outside this project. |
| Third-party libraries and fonts | Their own licenses, listed below |

### The name

"Orys" and "Orys Stage" are the project's names. You may use them to refer to this project, and
a fork may say it is based on Orys Stage, as long as it clearly credits the original project
(for example: "based on Orys Stage, https://github.com/qruez/orys-stage"). A fork must not present
itself as the original or use the Orys logo.

### Scene media attribution

The scene media were made by the Orys Stage project. When you reuse them under CC BY-SA 4.0,
credit "Orys Stage" with a link to the repository and share your changes under the same license.

## Third-party software

The app bundles or links the following. Each keeps its own license; full texts ship with each
package (in `node_modules/` and the Cargo registry) and on the linked pages.

### JavaScript (bundled into the app)

| Package | License |
|---|---|
| [three](https://github.com/mrdoob/three.js) | MIT |
| [gsap](https://gsap.com) | GSAP Standard "No Charge" License, https://gsap.com/standard-license |
| [@tauri-apps/api](https://github.com/tauri-apps/tauri), plugin-autostart, plugin-dialog | MIT OR Apache-2.0 |

### Fonts (bundled into the app)

All of these are licensed under the [SIL Open Font License 1.1](https://openfontlicense.org), via
[Fontsource](https://fontsource.org): Anton, Archivo Black, Bebas Neue, Big Shoulders Display,
Bodoni Moda, Bricolage Grotesque, Chakra Petch, Cinzel, Dela Gothic One, Instrument Serif, Inter,
League Spartan, Michroma, Montserrat, Oswald, Playfair Display, Poppins, Space Grotesk, Syne,
Tektur, Unbounded. The OFL text and each font's copyright line are in its package under
`node_modules/@fontsource*/<font>/LICENSE`.

### Rust (compiled into the app)

The Rust core depends on about 460 crates (Tauri, the `windows` crate and their dependencies).
They are licensed under MIT, Apache-2.0, BSD-3-Clause, ISC, Zlib, Unlicense, MPL-2.0 (cssparser,
selectors, dtoa-short, option-ext) and Unicode-3.0 (ICU4X crates), all compatible with the GPL.
To list them with their license texts:

```powershell
cargo install cargo-about
cd src-tauri
cargo about init
cargo about generate about.hbs > third-party-licenses.html
```

### Services used at runtime

- Lyrics come from [LRCLIB](https://lrclib.net) while the app runs. They are not stored in this
  repository; the rights to the lyrics belong to their owners.
- Playback information comes from Windows (the System Media Transport Controls).

## Not affiliated

Orys Stage is not affiliated with, endorsed by or sponsored by Spotify AB. Spotify is a trademark
of Spotify AB.
