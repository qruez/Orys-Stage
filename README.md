# Orys Stage

[Türkçe](README.tr.md)

Orys Stage turns your Windows desktop into a stage for the song you're playing on Spotify. A
now-playing card shows the cover and controls, the lyrics appear word by word in time with the
music, and live 3D scenes move to the beat.

## Features

- **Synced lyrics, word by word.** Heavy words get an accent; colour words show in their own
  colour; some words have their own moment (a word about fire catches fire for as long as it is
  sung, "lay low" sinks and holds).
- **Now playing card.** A glass card on the desktop that opens into a player: play/pause, next,
  previous, seek and volume.
- **Scenes.** Layered live scenes with 3D figures, haze and light that react to the beat.
- **Clock and nickname widgets**, and an editor to place every widget where you want it.
- **Light on resources.** It pauses itself when a window covers the desktop or a game runs full
  screen.

## Requirements

- Windows 11 (Windows 10 may work but is not tested).
- The Spotify desktop app. Orys Stage reads what is playing from Windows' media controls; it
  does not need your Spotify account.
- Microsoft Edge WebView2 Runtime (already part of Windows 11).

## Install

Download `Orys.Stage_x.y.z_x64-setup.exe` from
[Releases](https://github.com/qruez/orys-stage/releases) and run it.

The installer is not code-signed, so Windows SmartScreen may show "Windows protected your PC".
Click **More info**, then **Run anyway**. If you would rather not, build it yourself (below).

## Build from source

You need [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) (stable, MSVC toolchain) and
the Visual Studio C++ build tools.

```powershell
npm install
npm run tauri dev      # run with hot reload
npm run tauri build    # installer in src-tauri/target/release/bundle/nsis
```

Tests:

```powershell
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

Run `cargo` from PowerShell rather than Git Bash: Git Bash's `link` shadows the MSVC linker.

## Personal project

Orys Stage is a hobby project, built for my own desktop and shared as is. There is no support
or update schedule. Issues and pull requests are welcome, but may take a while.

## Legal

- **Not affiliated with Spotify.** Orys Stage is not affiliated with, endorsed by or sponsored by
  Spotify AB. Spotify is a trademark of Spotify AB.
- **Lyrics.** Lyrics are fetched from [LRCLIB](https://lrclib.net) while the app runs and are not
  stored in this repository. The rights to the lyrics belong to their owners.
- **Upcoming songs.** The list of upcoming songs is read from the Spotify desktop app's window
  through Windows UI Automation (the same accessibility tree screen readers use): no screenshot,
  no Spotify login, nothing leaves your PC. Covers for those songs are looked up on Apple's public
  iTunes Search, which sends their title and first artist to Apple. Both can be switched off in the
  control window.
- **License.** The source code is licensed under the
  [GNU General Public License v3.0 or later](LICENSE), with an additional permission for the GSAP
  library. Scene media are licensed under [CC BY-SA 4.0](LICENSE-ASSETS). The Orys logo is not
  licensed for reuse. See [NOTICE.md](NOTICE.md) for what covers what, the rules for the name, and
  third-party licenses.
