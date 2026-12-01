<p align="center">
  <img src=".github/media/banner.png" alt="Stremio+: Stremio, plus everything you check before you press play." width="100%">
</p>

<p align="center">
  <a href="https://github.com/reliskdev/Stremio-Plus/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/reliskdev/Stremio-Plus?style=flat-square&color=8a3cf0&label=release"></a>
  <img alt="macOS" src="https://img.shields.io/badge/macOS-supported-8a3cf0?style=flat-square&logo=apple&logoColor=white">
  <img alt="Windows and Linux" src="https://img.shields.io/badge/Windows%20%C2%B7%20Linux-beta-555?style=flat-square">
  <a href="https://github.com/reliskdev/Stremio-Plus/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/reliskdev/Stremio-Plus?style=flat-square&color=555"></a>
</p>

**Stremio+** is a mod for the Stremio desktop app, in the spirit of Spicetify for Spotify. It adds Rotten Tomatoes
scores, trailers, episode ratings, where to watch, streaming service pages and a sharper player, and it looks like
Stremio shipped them itself. Your addons, library, account and streaming work exactly as before, and one command puts
stock Stremio back.

<p align="center">
  <img src=".github/media/clips/hero.webp" alt="The Board: Spotlight with Rotten Tomatoes scores and the trailer playing behind it" width="100%">
</p>

## What you get

### Scores where you decide
Tomatometer and Popcornmeter on every title, with Certified Fresh and Verified Hot marks, the critics consensus, what
audiences say, the trailer, photos and cast. Hover any poster for its scores and awards, no click needed.

<p align="center">
  <img src=".github/media/details.webp" alt="Details page with the Rotten Tomatoes panel" width="49%">
  <img src=".github/media/clips/hover.webp" alt="Hovering posters shows the Tomatometer, Popcornmeter and awards" width="49%">
</p>

### Every episode, rated
A season by episode grid of IMDb and SeriesGraph community ratings for any show, with your watched episodes ticked.
Jump straight to an episode, or let "Random great episode" pick a classic you haven't seen.

<p align="center">
  <img src=".github/media/clips/ratings.webp" alt="Episode ratings grid for a whole series" width="100%">
</p>

### Where to watch and what to watch next
See which of your services carry a title before you go looking. A page for every major streaming service shows this
week's top movies and shows, what's trending and what's new. "Picked for you" rows learn from your library and your
thumbs up or down.

<p align="center">
  <img src=".github/media/service-page.webp" alt="Netflix service page with this week's top titles" width="49%">
  <img src=".github/media/services-row.webp" alt="Streaming services row on the Board" width="49%">
</p>

### A sharper player (macOS)
- **Sync subtitles** to the dialogue in one click, even when the frame rate is off.
- **Skip intro**, learned from the audio of the episodes you watch.
- **Seek bar previews**: a frame of the video above the time as you scrub.
- **Sharper scaling, debanding and HDR tone mapping** through Stremio's own player, plus night mode and dialogue boost.
- **Up next** cards with the episode's rating, or a similar movie when the credits roll.
- **Now Playing** in Control Center and on your media keys, with the episode's artwork.

## Install

You need the official [Stremio](https://www.stremio.com/downloads) app (Stremio 5 on Windows). Node.js 20+ is used if
you have it; otherwise the installer downloads a private copy just for Stremio+. To update later, run
`stremio-plus update` (or the installer again); your settings and caches are kept.

**macOS / Linux** (Terminal):

```bash
curl -fsSL https://raw.githubusercontent.com/reliskdev/Stremio-Plus/main/install.sh | bash
```

**Windows** (PowerShell):

```powershell
irm https://raw.githubusercontent.com/reliskdev/Stremio-Plus/main/install.ps1 | iex
```

Then open Stremio as usual (on Windows and Linux: the **Stremio+** shortcut). The first time, log in to your Stremio
account once: Stremio+ keeps its own login. There's nothing else to set up or install, and nothing is added to your
account, so Stremio on your other devices stays exactly as it was.

| | macOS | Windows | Linux |
|---|---|---|---|
| Status | supported | beta | beta |
| Installs to | `~/.stremio-plus` | `%LOCALAPPDATA%\Stremio-Plus` | `~/.local/share/stremio-plus` |
| Opens with | Stremio itself (patched, restorable) | Stremio+ shortcut | Stremio+ shortcut |
| Transparent title bar, player upgrades, Now Playing | yes | no | no |

## Everyday use

```bash
stremio-plus status     # what's installed, patched and running, plus a health check of the data sources
stremio-plus update     # update to the latest release (--check only looks)
stremio-plus vanilla    # back to stock Stremio (until the next launch)
stremio-plus restore    # macOS: undo the patch, Apple's signature comes back
stremio-plus logs       # follow the server log
stremio-plus uninstall  # remove everything Stremio+ installed
```

## How it works

Stremio's desktop app shows its interface from a web page. Stremio+ runs a small local server that serves a modified
copy of [stremio-web](https://github.com/Stremio/stremio-web) along with the Rotten Tomatoes, JustWatch and
SeriesGraph data the mods show. On macOS it patches
Stremio so every launch (Dock, Spotlight, links) opens that copy, keeping backups so `restore` returns the original app.
On Windows and Linux the shortcut starts Stremio pointed at it.

## Samsung TV

A Stremio+ app for Samsung TVs is in progress.

## Development

```bash
cd addon && npm install
bin/stremio-plus apply             # rebuild the UI, restart the server, relaunch Stremio
bin/stremio-plus test board        # headless screenshots of the UI → tools/ui-test/shots/
node tools/package.js --release    # release tarball (+ GitHub release)
```

A development checkout keeps the stremio-web fork in `web/`, with mod code in `web/src/rt` and `web/src/mods` and
small edits to upstream files tagged `[rt-mod]` / `[mods]`, so updating to a new Stremio release is a rebase.

## Caveats

Rotten Tomatoes has no public API: Stremio+ reads the data behind rottentomatoes.com and can break if the site
changes. Stremio+ is an unofficial fan project, not affiliated with Stremio, Rotten Tomatoes, IMDb, SeriesGraph or
JustWatch. For personal use.

## License

Stremio+'s own code (this repository) is [MIT](LICENSE). Release downloads also contain a build of a modified
[stremio-web](https://github.com/Stremio/stremio-web), which stays under its original GPL-2.0 license. The bundled
Anime4K shaders are MIT.

---

<p align="center">If Stremio+ makes your movie nights better, a ⭐ helps other people find it.</p>
