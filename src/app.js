import { gitTimelineCatalog, featuredLiveRepos } from "./catalog.js";
import {
  buildDagLayout,
  buildTranscript,
  describeStageBeat,
  formatClock,
  generateAmbientDemoRepo
} from "./dag.js";
import {
  clearRepoCache,
  fetchGitHubRepo,
  getCacheStats,
  getStoredToken,
  parseGitHubInput,
  setStoredToken
} from "./github.js";
import { AmbientSoundtrack } from "./audio.js";
import { StageRenderer, renderScrubber } from "./renderer.js";

const $ = id => document.getElementById(id);

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shapeHtml(shape, color) {
  const cls = `gt-shape-dot gt-shape-${shape || "circle"}`;
  if (shape === "triangle") {
    return `<span class="${cls}" style="color:${color}"></span>`;
  }
  return `<span class="${cls}" style="background:${color}"></span>`;
}

// ==================== APP STATE ====================

const appRoot = $("app");
const stageCanvas = $("stage-canvas");
const scrubberCanvas = $("scrubber-canvas");
const renderer = new StageRenderer(stageCanvas);
const soundtrack = new AmbientSoundtrack();

const ambientRepo = generateAmbientDemoRepo();
const ambientLayout = buildDagLayout(ambientRepo.commits, {
  defaultBranch: "main",
  lengthPreset: "extended"
});

const state = {
  mode: "landing", // "landing" | "stage"
  repo: ambientRepo,
  layout: ambientLayout,
  floatIndex: 18,
  playing: true,
  speed: 1,
  autoCamera: true,
  selectedAuthor: null,
  hoveredIndex: -1,
  showTicker: true,
  showControls: true,
  showEveryCommit: false,
  openDrawer: null,
  lastRenderedCommitIdx: -1,
  settings: {
    lengthPreset: "natural",
    sound: false,
    loop: false,
    showNotes: true,
    showMainLabel: true,
    showPresent: true,
    showLegend: true,
    noFlashes: false,
    holdCamera: false,
    highContrast: false
  }
};

// ==================== HELPERS ====================

function findPrebuiltByFullName(fullName) {
  const target = (fullName || "").toLowerCase();
  return gitTimelineCatalog.find(r => r.fullName.toLowerCase() === target) || null;
}

function setLoading(visible, repoLabel = "", statusText = "") {
  const el = $("loading-overlay");
  el.hidden = !visible;
  if (visible) {
    $("loading-repo").textContent = repoLabel;
    $("loading-status").textContent = statusText;
  }
}

function setError(targetId, msg) {
  const el = $(targetId);
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = "";
  } else {
    el.hidden = false;
    el.textContent = msg;
  }
}

function closeAllDrawers() {
  ["events-drawer", "settings-drawer", "help-drawer"].forEach(id => {
    $(id).hidden = true;
  });
  state.openDrawer = null;
  updateHudButtons();
}

function toggleDrawer(drawerId) {
  if (state.openDrawer === drawerId) {
    closeAllDrawers();
    return;
  }
  closeAllDrawers();
  $(drawerId).hidden = false;
  state.openDrawer = drawerId;
  if (drawerId === "events-drawer") renderEventsList();
  if (drawerId === "help-drawer") renderHelpDrawer();
  if (drawerId === "settings-drawer") refreshCacheUi();
  updateHudButtons();
}

function openSelectionModal(pushHash = false) {
  setError("modal-error", "");
  $("selection-modal").hidden = false;
  if (pushHash && window.location.hash !== "#selection") {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#selection`);
  }
}

function closeSelectionModal() {
  $("selection-modal").hidden = true;
  if (window.location.hash === "#selection") {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }
}

function enterLanding() {
  closeAllDrawers();
  closeSelectionModal();
  state.mode = "landing";
  state.repo = ambientRepo;
  state.layout = ambientLayout;
  state.floatIndex = 18;
  state.playing = true;
  state.selectedAuthor = null;
  state.hoveredIndex = -1;
  soundtrack.setPlaying(false);

  appRoot.classList.add("is-landing");
  $("landing-view").hidden = false;
  $("stage-hud").hidden = true;
  $("stage-tooltip").hidden = true;
  renderer.resetCamera(ambientLayout, true);

  if (window.location.search) {
    window.history.replaceState(null, "", window.location.pathname);
  }
}

function enterStage(repoObj, updateUrl = true) {
  closeSelectionModal();
  closeAllDrawers();
  setError("landing-error", "");
  setError("modal-error", "");

  state.mode = "stage";
  state.repo = repoObj;
  state.layout = buildDagLayout(repoObj.commits, {
    branchTipsBySha: repoObj.branchTipsBySha || {},
    defaultBranch: repoObj.defaultBranch || "main",
    lengthPreset: state.settings.lengthPreset
  });
  state.floatIndex = 0;
  state.playing = true;
  state.autoCamera = !state.settings.holdCamera;
  state.selectedAuthor = null;
  state.hoveredIndex = -1;
  state.lastRenderedCommitIdx = -1;

  appRoot.classList.remove("is-landing");
  $("landing-view").hidden = true;
  $("stage-hud").hidden = false;

  // Populate top repo badge
  $("hud-repo-name").textContent = repoObj.fullName;
  $("hud-repo-link").href = repoObj.url || `https://github.com/${repoObj.fullName}`;
  const spanLabel =
    repoObj.yearSpan ||
    (repoObj.dateRange ? repoObj.dateRange.replace(/-\d\d-\d\d/g, "") : "");
  const scopePart = repoObj.scopeLabel ? ` · ${repoObj.scopeLabel}` : ` · ${state.layout.stats.commits} commits`;
  $("hud-repo-span").textContent = `${spanLabel}${scopePart}`;

  renderer.resetCamera(state.layout, false);
  soundtrack.setTempoForRepo(state.layout.stats.commits);
  soundtrack.setPlaying(state.settings.sound && state.playing);

  updateFilterBanner();
  updateHudButtons();
  updateStageHudText(true);
  renderTicker(0, true);
  renderHelpDrawer();

  if (updateUrl && repoObj.fullName && repoObj.id !== "ambient-demo") {
    const nextUrl = `${window.location.pathname}?repo=${encodeURIComponent(repoObj.fullName)}`;
    window.history.replaceState(null, "", nextUrl);
  }
}

function rebuildLayoutKeepingPosition() {
  if (state.mode !== "stage") return;
  const savedIdx = state.floatIndex;
  state.layout = buildDagLayout(state.repo.commits, {
    branchTipsBySha: state.repo.branchTipsBySha || {},
    defaultBranch: state.repo.defaultBranch || "main",
    lengthPreset: state.settings.lengthPreset
  });
  state.floatIndex = Math.min(savedIdx, Math.max(0, state.layout.nodes.length - 1));
  updateStageHudText(true);
  if (state.openDrawer === "events-drawer") renderEventsList();
}

async function loadRepository(rawInput, opts = {}) {
  const errTarget = opts.errorTarget || "landing-error";
  setError(errTarget, "");

  const trimmed = (rawInput || "").trim();
  if (!trimmed) {
    // Empty input + PLAY DEMO launches Hybrid-3DGS instant showcase!
    const demo =
      findPrebuiltByFullName("christopherohit/Hybrid-3DGS") || gitTimelineCatalog[0];
    if (demo) {
      enterStage(demo, true);
    }
    return;
  }

  const parsed = parseGitHubInput(trimmed);
  if (!parsed) {
    setError(
      errTarget,
      "Please enter a valid GitHub URL (https://github.com/owner/repo) or owner/repo."
    );
    return;
  }

  // Instant playback for pre-built snapshots unless caller requested bypassCache ("Fetch latest")
  if (!opts.bypassCache && !parsed.branch) {
    const prebuilt = findPrebuiltByFullName(parsed.fullName);
    if (prebuilt) {
      enterStage(prebuilt, true);
      return;
    }
  }

  setLoading(true, parsed.fullName, "Reading repository metadata…");
  try {
    const liveRepo = await fetchGitHubRepo(trimmed, {
      bypassCache: Boolean(opts.bypassCache),
      onProgress: msg => {
        $("loading-status").textContent = msg;
      }
    });
    setLoading(false);
    enterStage(liveRepo, true);
    refreshCacheUi();
  } catch (err) {
    setLoading(false);
    setError(errTarget, err.message || "Failed to load repository from GitHub.");
  }
}

// ==================== HUD & DRAWER RENDERERS ====================

function updateHudButtons() {
  $("camera-btn").classList.toggle("is-on", state.autoCamera && !state.settings.holdCamera);
  $("events-btn").classList.toggle("is-on", state.openDrawer === "events-drawer");
  $("settings-btn").classList.toggle("is-on", state.openDrawer === "settings-drawer");
  $("help-btn").classList.toggle("is-on", state.openDrawer === "help-drawer");

  $("play-pause-btn").textContent = state.playing ? "❚❚" : "▶";
  $("toggle-ticker-btn").classList.toggle("is-on", state.showTicker);
  $("commit-ticker").hidden = !state.showTicker;

  $("toggle-controls-btn").classList.toggle("is-on", state.showControls);
  $("transport-controls").hidden = !state.showControls;
  $("stage-legend").hidden = !state.settings.showLegend;

  $("mute-btn").textContent = state.settings.sound ? "SOUND ON" : "SOUND OFF";
  $("mute-btn").classList.toggle("is-on", state.settings.sound);
  $("opt-sound").checked = state.settings.sound;

  document.querySelectorAll(".gt-speed-btn").forEach(btn => {
    btn.classList.toggle("is-active", Number(btn.dataset.speed) === state.speed);
  });

  document.querySelectorAll(".gt-seg-btn").forEach(btn => {
    btn.classList.toggle("is-active", btn.dataset.length === state.settings.lengthPreset);
  });
}

function updateFilterBanner() {
  const banner = $("filter-banner");
  if (!state.selectedAuthor) {
    banner.hidden = true;
  } else {
    banner.hidden = false;
    $("filter-banner-text").textContent = `Spotlighting contributor: ${state.selectedAuthor}`;
  }
}

function currentElapsedSec() {
  const nodes = state.layout.nodes;
  if (!nodes.length) return 0;
  const idx = Math.max(0, Math.min(nodes.length - 1, Math.floor(state.floatIndex)));
  const next = Math.min(nodes.length - 1, idx + 1);
  const frac = state.floatIndex - idx;
  return nodes[idx].showTimeSec + (nodes[next].showTimeSec - nodes[idx].showTimeSec) * frac;
}

function updateStageHudText(force = false) {
  if (state.mode !== "stage" || !state.layout.nodes.length) return;
  const nodes = state.layout.nodes;
  const idx = Math.max(0, Math.min(nodes.length - 1, Math.floor(state.floatIndex)));
  const n = nodes[idx];

  $("hud-clock").textContent = `${formatClock(currentElapsedSec())} / ${formatClock(state.layout.durationSec)}`;

  if (!force && idx === state.lastRenderedCommitIdx) return;
  state.lastRenderedCommitIdx = idx;

  $("hud-month-year").textContent = n.monthLabel || "TIMELINE";
  $("hud-narrative").textContent = describeStageBeat(state.layout, state.floatIndex);
  $("hud-commit-counter").textContent = `Commit ${idx + 1} / ${nodes.length}`;
  $("hud-open-branches").textContent =
    n.openBranches === 1 ? "1 branch active" : `${n.openBranches} branches active`;

  const pct = nodes.length > 1 ? Math.round((idx / (nodes.length - 1)) * 100) : 100;
  $("scrubber-wrap").setAttribute("aria-valuenow", String(pct));

  renderTicker(idx);
}

function renderTicker(curIdx) {
  if (!state.showTicker || state.mode !== "stage") return;
  const container = $("commit-ticker");
  const nodes = state.layout.nodes;
  if (!nodes.length) {
    container.innerHTML = "";
    return;
  }

  // Show up to 5 most recently arrived commits (newest on left, sliding in!)
  const start = Math.max(0, curIdx - 4);
  const slice = nodes.slice(start, curIdx + 1).reverse();

  container.innerHTML = slice
    .map((n, pos) => {
      const badge =
        n.tags.length > 0
          ? `<span class="gt-ticker-badge is-tag">${escapeHtml(n.tags[0])}</span>`
          : n.isMerge
          ? `<span class="gt-ticker-badge">merge · ${n.convergeCount}</span>`
          : "";
      return `
        <div class="gt-ticker-card ${pos === 0 ? "is-current" : ""}" style="border-left-color:${n.authorColor}" data-seek-idx="${n.index}">
          <div class="gt-ticker-top">
            <span class="gt-ticker-sha">${escapeHtml(n.sha)}</span>
            ${badge}
          </div>
          <div class="gt-ticker-msg" title="${escapeHtml(n.message)}">${escapeHtml(n.message)}</div>
          <div class="gt-ticker-author">
            ${shapeHtml(n.authorShape, n.authorColor)}
            <span>${escapeHtml(n.author)}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderEventsList() {
  const list = $("events-list");
  if (!state.layout || !state.layout.nodes.length) {
    list.innerHTML = "";
    return;
  }

  const curIdx = Math.floor(state.floatIndex);
  const items = state.showEveryCommit
    ? [...state.layout.nodes].reverse().map(n => ({
        kind: n.tags.length ? "Tag" : n.isMerge ? "Merge" : n.isMain ? "Main" : "Branch",
        index: n.index,
        timeSec: n.showTimeSec,
        sha: n.sha,
        dateLabel: n.dateLabel,
        title: n.message,
        meta: `${n.author}${n.branchLabel ? ` · ${n.branchLabel}` : ""}`
      }))
    : [...state.layout.events].reverse();

  list.innerHTML = items
    .map(ev => {
      const kindCls =
        ev.kind === "Merge"
          ? "is-merge"
          : ev.kind === "Dormancy"
          ? "is-dormancy"
          : ev.kind === "Tag"
          ? "is-tag"
          : "";
      return `
        <button type="button" class="gt-event-item ${ev.index === curIdx ? "is-active" : ""}" data-jump-idx="${ev.index}">
          <div class="gt-event-head">
            <span class="gt-event-kind ${kindCls}">${escapeHtml(ev.kind)}</span>
            <span>${formatClock(ev.timeSec)} · ${escapeHtml(ev.dateLabel)} · ${escapeHtml(ev.sha)}</span>
          </div>
          <div class="gt-event-title">${escapeHtml(ev.title)}</div>
          <div class="gt-event-meta">${escapeHtml(ev.meta)}</div>
        </button>
      `;
    })
    .join("");
}

function renderHelpDrawer() {
  const st = state.layout.stats;
  $("help-stats-grid").innerHTML = [
    ["Commits", st.commits],
    ["Merges", st.merges],
    ["Roots", st.roots],
    ["Threads", st.threads],
    ["Release tags", st.tags],
    ["Main line", st.defaultBranch]
  ]
    .map(
      ([lbl, val]) => `
        <div class="gt-stat-cell">
          <span class="gt-stat-val">${escapeHtml(val)}</span>
          <span class="gt-stat-lbl">${escapeHtml(lbl)}</span>
        </div>
      `
    )
    .join("");

  $("help-contributors").innerHTML = state.layout.contributors
    .map(
      c => `
        <button type="button" class="gt-contrib-row ${state.selectedAuthor === c.name ? "is-selected" : ""}" data-contrib="${escapeHtml(c.name)}">
          <span class="gt-contrib-left">
            ${shapeHtml(c.shape, c.color)}
            <span class="gt-contrib-name">${escapeHtml(c.name)}</span>
          </span>
          <span class="gt-contrib-count">${c.count}</span>
        </button>
      `
    )
    .join("");
}

function refreshCacheUi() {
  const stats = getCacheStats();
  $("cache-info").textContent = `${stats.kb} KB of cached GitHub responses (${stats.count} ${
    stats.count === 1 ? "repository" : "repositories"
  })`;
  const tok = getStoredToken();
  $("token-status").textContent = tok
    ? "Personal token saved locally (5,000 req/hr limit active)."
    : "No token stored (using public 60 req/hr GitHub API).";
}

function populateSelectionShelf() {
  $("prebuilt-shelf").innerHTML = gitTimelineCatalog
    .map(
      r => `
        <button type="button" class="gt-shelf-card" data-select-repo="${escapeHtml(r.fullName)}">
          <div class="gt-shelf-top">
            <span class="gt-shelf-name">${escapeHtml(r.repo)}</span>
            <span class="gt-shelf-lang">${escapeHtml(r.language)}</span>
          </div>
          <span class="gt-shelf-desc">${escapeHtml(r.tagline)}</span>
          <span class="gt-shelf-meta">${r.stats.commits} commits · ${r.stats.merges} merges · ${escapeHtml(r.dateRange)}</span>
        </button>
      `
    )
    .join("");

  $("live-shelf").innerHTML = featuredLiveRepos
    .map(
      r => `
        <button type="button" class="gt-shelf-card" data-select-repo="${escapeHtml(r.fullName)}">
          <div class="gt-shelf-top">
            <span class="gt-shelf-name">${escapeHtml(r.fullName)}</span>
            <span class="gt-shelf-lang">${escapeHtml(r.language)}</span>
          </div>
          <span class="gt-shelf-desc">${escapeHtml(r.tagline)}</span>
          <span class="gt-shelf-meta">Fetch live via GitHub REST API →</span>
        </button>
      `
    )
    .join("");
}

// ==================== PLAYBACK CONTROLS ====================

function seekToIndex(targetIdx, pause = false) {
  const maxIdx = Math.max(0, state.layout.nodes.length - 1);
  state.floatIndex = Math.max(0, Math.min(maxIdx, targetIdx));
  if (pause) {
    state.playing = false;
    soundtrack.setPlaying(false);
  }
  updateStageHudText(true);
  updateHudButtons();
}

function togglePlay() {
  if (state.mode !== "stage") return;
  const maxIdx = Math.max(0, state.layout.nodes.length - 1);
  if (!state.playing && state.floatIndex >= maxIdx - 0.05) {
    state.floatIndex = 0;
  }
  state.playing = !state.playing;
  soundtrack.setPlaying(state.settings.sound && state.playing);
  updateHudButtons();
}

function jumpLandmark(direction) {
  const marks = state.layout.landmarks;
  if (!marks || !marks.length) return;
  const cur = Math.floor(state.floatIndex);
  if (direction > 0) {
    const next = marks.find(m => m > cur);
    seekToIndex(next !== undefined ? next : marks[marks.length - 1]);
  } else {
    const prev = [...marks].reverse().find(m => m < cur);
    seekToIndex(prev !== undefined ? prev : 0);
  }
}

function downloadTranscript() {
  const txt = buildTranscript(state.repo, state.layout);
  const blob = new Blob([txt], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `gittimeline-${(state.repo.repo || "repo").replace(/[^a-z0-9_-]/gi, "-")}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ==================== EVENT WIRING ====================

function wireEvents() {
  // Landing input dynamic PLAY / PLAY DEMO label
  const repoInput = $("repo-input");
  repoInput.addEventListener("input", () => {
    $("repo-submit-label").textContent = repoInput.value.trim() ? "PLAY" : "PLAY DEMO";
    setError("landing-error", "");
  });

  $("repo-form").addEventListener("submit", e => {
    e.preventDefault();
    loadRepository(repoInput.value, { errorTarget: "landing-error" });
  });

  $("modal-repo-form").addEventListener("submit", e => {
    e.preventDefault();
    loadRepository($("modal-repo-input").value, { errorTarget: "modal-error" });
  });

  document.querySelectorAll("[data-quick-repo]").forEach(btn => {
    btn.addEventListener("click", () => {
      loadRepository(btn.dataset.quickRepo, { errorTarget: "landing-error" });
    });
  });

  $("open-selection-btn").addEventListener("click", () => openSelectionModal(true));
  $("landing-selection-top-btn").addEventListener("click", () => openSelectionModal(true));
  $("switch-repo-btn").addEventListener("click", () => openSelectionModal(false));

  document.querySelectorAll("[data-close-modal]").forEach(el => {
    el.addEventListener("click", closeSelectionModal);
  });

  $("selection-modal").addEventListener("click", e => {
    const card = e.target.closest("[data-select-repo]");
    if (card) {
      loadRepository(card.dataset.selectRepo, { errorTarget: "modal-error" });
    }
  });

  // Top HUD actions
  $("home-btn").addEventListener("click", enterLanding);
  $("camera-btn").addEventListener("click", () => {
    state.autoCamera = !state.autoCamera;
    if (state.autoCamera) {
      state.settings.holdCamera = false;
      $("opt-hold-camera").checked = false;
    }
    updateHudButtons();
  });
  $("events-btn").addEventListener("click", () => toggleDrawer("events-drawer"));
  $("settings-btn").addEventListener("click", () => toggleDrawer("settings-drawer"));
  $("help-btn").addEventListener("click", () => toggleDrawer("help-drawer"));

  document.querySelectorAll("[data-close-drawer]").forEach(btn => {
    btn.addEventListener("click", closeAllDrawers);
  });

  // Commit ticker click-to-seek
  $("commit-ticker").addEventListener("click", e => {
    const card = e.target.closest("[data-seek-idx]");
    if (card) seekToIndex(Number(card.dataset.seekIdx));
  });

  // Transport controls
  $("play-pause-btn").addEventListener("click", togglePlay);
  $("step-back-btn").addEventListener("click", () => seekToIndex(Math.floor(state.floatIndex) - 1, true));
  $("step-fwd-btn").addEventListener("click", () => seekToIndex(Math.floor(state.floatIndex) + 1, true));
  $("prev-landmark-btn").addEventListener("click", () => jumpLandmark(-1));
  $("next-landmark-btn").addEventListener("click", () => jumpLandmark(1));

  document.querySelectorAll(".gt-speed-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.speed = Number(btn.dataset.speed) || 1;
      updateHudButtons();
    });
  });

  $("toggle-ticker-btn").addEventListener("click", () => {
    state.showTicker = !state.showTicker;
    updateHudButtons();
    if (state.showTicker) renderTicker(Math.floor(state.floatIndex));
  });

  $("toggle-controls-btn").addEventListener("click", () => {
    state.showControls = !state.showControls;
    updateHudButtons();
  });

  $("dismiss-legend-btn").addEventListener("click", () => {
    state.settings.showLegend = false;
    $("opt-legend").checked = false;
    updateHudButtons();
  });

  // Audio controls
  const toggleSound = nextVal => {
    state.settings.sound = nextVal;
    soundtrack.setEnabled(nextVal);
    soundtrack.setPlaying(nextVal && state.mode === "stage" && state.playing);
    updateHudButtons();
  };
  $("mute-btn").addEventListener("click", () => toggleSound(!state.settings.sound));
  $("opt-sound").addEventListener("change", e => toggleSound(e.target.checked));
  $("volume-slider").addEventListener("input", e => {
    soundtrack.setVolume(e.target.value);
    if (!state.settings.sound && Number(e.target.value) > 0) {
      toggleSound(true);
    }
  });

  // Scrubber click & drag
  const scrubberWrap = $("scrubber-wrap");
  let scrubbing = false;
  const scrubFromClientX = clientX => {
    if (!state.layout.nodes.length) return;
    const rect = scrubberWrap.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left - 10) / Math.max(20, rect.width - 20)));
    seekToIndex(pct * (state.layout.nodes.length - 1));
  };
  scrubberWrap.addEventListener("pointerdown", e => {
    scrubbing = true;
    scrubberWrap.setPointerCapture(e.pointerId);
    scrubFromClientX(e.clientX);
  });
  scrubberWrap.addEventListener("pointermove", e => {
    if (scrubbing) scrubFromClientX(e.clientX);
  });
  scrubberWrap.addEventListener("pointerup", () => {
    scrubbing = false;
  });

  // Events drawer
  $("show-every-commit-toggle").addEventListener("change", e => {
    state.showEveryCommit = e.target.checked;
    renderEventsList();
  });
  $("download-transcript-btn").addEventListener("click", downloadTranscript);
  $("events-list").addEventListener("click", e => {
    const item = e.target.closest("[data-jump-idx]");
    if (item) {
      seekToIndex(Number(item.dataset.jumpIdx));
      renderEventsList();
    }
  });

  // Settings drawer controls
  document.querySelectorAll(".gt-seg-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.settings.lengthPreset = btn.dataset.length;
      updateHudButtons();
      rebuildLayoutKeepingPosition();
    });
  });

  $("opt-loop").addEventListener("change", e => {
    state.settings.loop = e.target.checked;
  });
  $("opt-notes").addEventListener("change", e => {
    state.settings.showNotes = e.target.checked;
  });
  $("opt-main-label").addEventListener("change", e => {
    state.settings.showMainLabel = e.target.checked;
  });
  $("opt-present").addEventListener("change", e => {
    state.settings.showPresent = e.target.checked;
  });
  $("opt-legend").addEventListener("change", e => {
    state.settings.showLegend = e.target.checked;
    updateHudButtons();
  });
  $("opt-no-flashes").addEventListener("change", e => {
    state.settings.noFlashes = e.target.checked;
    document.body.classList.toggle("no-flashes", e.target.checked);
  });
  $("opt-hold-camera").addEventListener("change", e => {
    state.settings.holdCamera = e.target.checked;
    if (e.target.checked) state.autoCamera = false;
    updateHudButtons();
  });
  $("opt-high-contrast").addEventListener("change", e => {
    state.settings.highContrast = e.target.checked;
    document.body.classList.toggle("high-contrast", e.target.checked);
  });

  $("refetch-latest-btn").addEventListener("click", () => {
    if (state.repo && state.repo.fullName && state.repo.id !== "ambient-demo") {
      loadRepository(state.repo.fullName, { bypassCache: true, errorTarget: "landing-error" });
    }
  });

  $("clear-cache-btn").addEventListener("click", () => {
    clearRepoCache();
    refreshCacheUi();
  });

  $("save-token-btn").addEventListener("click", () => {
    setStoredToken($("gh-token-input").value);
    $("gh-token-input").value = "";
    refreshCacheUi();
  });

  // Help contributor spotlighting
  $("help-contributors").addEventListener("click", e => {
    const row = e.target.closest("[data-contrib]");
    if (!row) return;
    const name = row.dataset.contrib;
    state.selectedAuthor = state.selectedAuthor === name ? null : name;
    updateFilterBanner();
    renderHelpDrawer();
  });

  $("clear-filter-btn").addEventListener("click", () => {
    state.selectedAuthor = null;
    updateFilterBanner();
    if (state.openDrawer === "help-drawer") renderHelpDrawer();
  });

  // Canvas free pan, wheel zoom, hover inspection, & click-to-seek
  let dragging = false;
  let dragMoved = false;
  let lastPx = 0;
  let lastPy = 0;

  stageCanvas.addEventListener("pointerdown", e => {
    if (state.mode !== "stage") return;
    dragging = true;
    dragMoved = false;
    lastPx = e.clientX;
    lastPy = e.clientY;
    stageCanvas.setPointerCapture(e.pointerId);
  });

  stageCanvas.addEventListener("pointermove", e => {
    if (state.mode !== "stage") return;
    if (dragging) {
      const dx = e.clientX - lastPx;
      const dy = e.clientY - lastPy;
      if (Math.hypot(dx, dy) > 3) dragMoved = true;
      lastPx = e.clientX;
      lastPy = e.clientY;
      if (dragMoved) {
        state.autoCamera = false;
        renderer.panBy(dx, dy);
        updateHudButtons();
      }
      return;
    }

    const hit = renderer.hitTest(state.layout, state.floatIndex, e.clientX, e.clientY);
    const tip = $("stage-tooltip");
    if (hit) {
      state.hoveredIndex = hit.node.index;
      const n = hit.node;
      tip.hidden = false;
      tip.innerHTML = `
        <div class="gt-tooltip-head">
          <span>${escapeHtml(n.sha)}</span>
          <span>${escapeHtml(n.dateLabel)}</span>
        </div>
        <div class="gt-tooltip-msg">${escapeHtml(n.message)}</div>
        <div class="gt-tooltip-meta">${escapeHtml(n.author)}${n.isMerge ? ` · merge (${n.convergeCount})` : ""}${n.tags.length ? ` · ${escapeHtml(n.tags.join(", "))}` : ""}</div>
      `;
      const left = Math.min(window.innerWidth - 328, Math.max(14, e.clientX + 14));
      const top = Math.min(window.innerHeight - 130, Math.max(14, e.clientY - 14));
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    } else {
      state.hoveredIndex = -1;
      tip.hidden = true;
    }
  });

  stageCanvas.addEventListener("pointerup", e => {
    if (!dragging) return;
    dragging = false;
    if (!dragMoved && state.mode === "stage") {
      const hit = renderer.hitTest(state.layout, state.floatIndex, e.clientX, e.clientY);
      if (hit) {
        seekToIndex(hit.node.index);
      }
    }
  });

  stageCanvas.addEventListener(
    "wheel",
    e => {
      if (state.mode !== "stage") return;
      e.preventDefault();
      state.autoCamera = false;
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      renderer.zoomAt(factor);
      updateHudButtons();
    },
    { passive: false }
  );

  // Keyboard shortcuts
  window.addEventListener("keydown", e => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      if (e.key === "Escape") e.target.blur();
      return;
    }

    if (e.key === "Escape") {
      if (!$("selection-modal").hidden) {
        closeSelectionModal();
      } else if (state.openDrawer) {
        closeAllDrawers();
      }
      return;
    }

    if (state.mode !== "stage") return;

    if (e.code === "Space") {
      e.preventDefault();
      togglePlay();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (e.shiftKey) jumpLandmark(1);
      else seekToIndex(Math.floor(state.floatIndex) + 1, true);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (e.shiftKey) jumpLandmark(-1);
      else seekToIndex(Math.floor(state.floatIndex) - 1, true);
    } else if (e.key === "e" || e.key === "E") {
      toggleDrawer("events-drawer");
    } else if (e.key === "c" || e.key === "C") {
      state.autoCamera = !state.autoCamera;
      if (state.autoCamera) {
        state.settings.holdCamera = false;
        $("opt-hold-camera").checked = false;
      }
      updateHudButtons();
    } else if (e.key === "m" || e.key === "M") {
      toggleSound(!state.settings.sound);
    } else if (e.key === "s" || e.key === "S") {
      toggleDrawer("settings-drawer");
    } else if (e.key === "?") {
      toggleDrawer("help-drawer");
    }
  });

  window.addEventListener("resize", () => {
    renderer.resize();
  });
}

// ==================== ANIMATION LOOP ====================

let lastFrameTs = 0;

function frame(ts) {
  const dt = lastFrameTs ? Math.min(0.08, (ts - lastFrameTs) / 1000) : 0.016;
  lastFrameTs = ts;

  const nodes = state.layout.nodes;
  const maxIdx = Math.max(0, nodes.length - 1);

  if (state.playing && maxIdx > 0) {
    if (state.mode === "landing") {
      // Gentle continuous ambient pace behind landing screen
      state.floatIndex += dt * 1.15;
      if (state.floatIndex >= maxIdx) {
        state.floatIndex = 12;
        renderer.resetCamera(state.layout, true);
      }
    } else {
      // Advance according to choreographed beat weights & show duration
      const curIdx = Math.min(maxIdx - 1, Math.floor(state.floatIndex));
      const beatDur = Math.max(
        0.12,
        nodes[curIdx + 1].showTimeSec - nodes[curIdx].showTimeSec
      );
      state.floatIndex += (dt * state.speed) / beatDur;

      if (state.floatIndex >= maxIdx) {
        if (state.settings.loop) {
          state.floatIndex = 0;
          renderer.resetCamera(state.layout, false);
        } else {
          state.floatIndex = maxIdx;
          state.playing = false;
          soundtrack.setPlaying(false);
          updateHudButtons();
        }
      }
      updateStageHudText(false);
    }
  }

  renderer.render({
    layout: state.layout,
    floatIndex: state.floatIndex,
    nowMs: ts,
    autoCamera: state.mode === "landing" ? true : state.autoCamera,
    holdCamera: state.mode === "landing" ? false : state.settings.holdCamera,
    isAmbient: state.mode === "landing",
    highContrast: state.settings.highContrast,
    noFlashes: state.settings.noFlashes,
    showNotes: state.settings.showNotes,
    showMainLabel: state.settings.showMainLabel,
    showPresent: state.settings.showPresent,
    selectedAuthor: state.selectedAuthor,
    hoveredIndex: state.hoveredIndex
  });

  if (state.mode === "stage") {
    renderScrubber(scrubberCanvas, state.layout, state.floatIndex, state.settings.highContrast);
  }

  window.requestAnimationFrame(frame);
}

// ==================== BOOTSTRAP ====================

populateSelectionShelf();
wireEvents();
refreshCacheUi();
renderer.resetCamera(ambientLayout, true);

// Handle deep links: ?repo=owner/repo or #selection
const urlParams = new URLSearchParams(window.location.search);
const requestedRepo = urlParams.get("repo");
if (requestedRepo) {
  loadRepository(requestedRepo, { errorTarget: "landing-error" });
} else if (window.location.hash === "#selection") {
  openSelectionModal(false);
}

window.requestAnimationFrame(frame);
