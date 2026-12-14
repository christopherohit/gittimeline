# GitTimeline

**Paste any public GitHub repository URL and watch its commit history perform itself live in your browser.**

- **Live App:** https://christopherohit.github.io/gittimeline/
- **Curated Selection Shelf:** https://christopherohit.github.io/gittimeline/#selection
- **Portfolio:** https://christopherohit.github.io/portfolio/

---

## Features

- **Universal Public Repo Loader:** Paste `https://github.com/owner/repo`, `https://github.com/owner/repo/tree/branch`, or `owner/repo` — fetched directly from `api.github.com` in your browser with local response caching and optional read-only GitHub token support (up to 5,000 req/hr).
- **Theatrical Canvas2D DAG Stage:**
  - Glowing straight ivory first-parent main trunk (`main`).
  - Smooth cubic-Bezier branch trajectories peeling above and below with resolved branch labels.
  - Distinct geometric contributor markers (circle, diamond, triangle, square) and luminous travelling comet sparks.
  - Concentric sized merge rings with incoming convergence spokes (`merge · N`, `N commits converge`).
  - Release tag gold beacons and dashed tails for unloaded shallow history boundaries.
- **Live Controls & Inspection:**
  - Top sliding live commit ticker cards (`COMMITS`), dismissible stage legend, uppercase month/year readout, narrative status line, beat-dotted scrubber with merge/tag landmarks, and `0.25×`–`4×` speed controls.
  - Spring-damped `Auto camera (C)` + drag-to-pan and mouse-wheel zoom (`Free look`).
  - **`Events (E)`** slide-over narrative drawer (quiet dormancy spans, major merges, releases, branches) with click-to-jump, `Show every commit` toggle, and plain-text transcript export.
  - **`Settings`** panel: `Brief` / `Natural` / `Extended` show length, Loop, No flashes, Hold camera still, High contrast, local cache controls, and optional read-only PAT.
  - **`Help (?)`** panel: repository anatomy stats, clickable contributor spotlight filter, and keyboard shortcuts.
  - **Optional Generative Ambient Soundtrack (`M`):** Synthesized in real time via the Web Audio API with zero external media tracking.

## Deep Links

Share any repository timeline directly:

```
https://christopherohit.github.io/gittimeline/?repo=christopherohit/Hybrid-3DGS
https://christopherohit.github.io/gittimeline/?repo=huggingface/peft
https://christopherohit.github.io/gittimeline/#selection
```

## Architecture

Zero-build vanilla ES modules deployed directly via GitHub Pages:

| Module | Responsibility |
| --- | --- |
| `src/dag.js` | First-parent trunk tracing, signed branch lane allocation, dormancy & merge choreography, procedural ambient demo |
| `src/github.js` | Universal GitHub URL/slug parser, paginated REST fetcher (`/repos`, `/commits`, `/branches`, `/tags`), `localStorage` cache |
| `src/renderer.js` | High-DPI Canvas2D stage renderer, Bezier spark trails, concentric merge rings, beat-dotted scrubber |
| `src/audio.js` | Pure Web Audio API harmonic ambient soundtrack |
| `src/catalog.js` | Pre-built instant commit snapshots for `@christopherohit` projects & curated open-source picks |
| `src/app.js` | Interactive HUD controller, deep-link routing, drawers, and keyboard shortcuts |

## Attribution

Built by [Nhan Huynh (@christopherohit)](https://christopherohit.github.io/portfolio/). Visual stage choreography and pacing inspired by GitTimeline.
