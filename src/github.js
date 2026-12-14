// Client-side GitHub REST API fetcher + localStorage response cache.
// Supports ANY public GitHub URL (`https://github.com/owner/repo`, `.git`, `/tree/...`, or `owner/repo`).
// Automatically loads the ENTIRE history for small/medium repos (<= 250 commits)
// and performs multi-year time-stratified sampling + active branch & release tag resolution
// for large multi-year repositories so the timeline spans from repo birth to present!

const CACHE_PREFIX = "gittimeline_cache_v2:";
const TOKEN_STORAGE_KEY = "gittimeline_gh_pat_v1";

export function parseGitHubInput(rawInput) {
  let s = (rawInput || "").trim();
  if (!s) return null;

  s = s
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/^github\.com\//i, "")
    .replace(/^git@github\.com:/i, "")
    .replace(/[?#].*$/, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");

  const parts = s.split("/").filter(Boolean);
  if (parts.length < 2) return null;

  const owner = parts[0];
  const repo = parts[1];
  let branch = null;
  if (parts.length >= 4 && (parts[2] === "tree" || parts[2] === "commits")) {
    branch = parts.slice(3).join("/");
  }

  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return null;
  }

  return { owner, repo, branch, fullName: `${owner}/${repo}` };
}

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredToken(token) {
  try {
    const clean = (token || "").trim();
    if (!clean) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    } else {
      localStorage.setItem(TOKEN_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

export function getCacheStats() {
  try {
    let bytes = 0;
    let count = 0;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        const val = localStorage.getItem(k) || "";
        bytes += (k.length + val.length) * 2;
        count += 1;
      }
    }
    return { bytes, count, kb: Math.round(bytes / 1024) };
  } catch {
    return { bytes: 0, count: 0, kb: 0 };
  }
}

export function clearRepoCache() {
  try {
    const toRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(CACHE_PREFIX) || k.startsWith("gittimeline_cache_v1:"))) {
        toRemove.push(k);
      }
    }
    toRemove.forEach(k => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

function readCachedRepo(key) {
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.repo || !Array.isArray(parsed.repo.commits)) return null;
    return parsed.repo;
  } catch {
    return null;
  }
}

function writeCachedRepo(key, repoObj) {
  try {
    localStorage.setItem(
      `${CACHE_PREFIX}${key}`,
      JSON.stringify({ savedAt: Date.now(), repo: repoObj })
    );
  } catch {
    // Ignore quota exceeded
  }
}

function makeHeaders() {
  const headers = { Accept: "application/vnd.github+json" };
  const token = getStoredToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function parseLastPageFromLink(linkHeader) {
  if (!linkHeader) return 1;
  const m = linkHeader.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/i);
  return m ? Number(m[1]) : 1;
}

function normalizeCommit(c, owner, tagBySha, extra = {}) {
  const shortSha = c.sha.slice(0, 7);
  const cInfo = c.commit || {};
  const authorObj = cInfo.author || cInfo.committer || {};
  const ghAuthor = c.author || {};
  let msg = (cInfo.message || "").split("\n")[0].trim();
  if (msg.length > 108) msg = `${msg.slice(0, 105)}...`;
  return {
    sha: shortSha,
    fullSha: c.sha,
    parents: (c.parents || []).map(p => p.sha.slice(0, 7)),
    date: authorObj.date || "",
    author: ghAuthor.login || authorObj.name || owner,
    message: msg,
    tags: tagBySha[shortSha] || [],
    onDefaultBranch: Boolean(extra.onDefaultBranch),
    branchHint: extra.branchHint || null
  };
}

/**
 * Fetch any public GitHub repository's multi-year commit history, branches & release tags.
 */
export async function fetchGitHubRepo(rawInput, options = {}) {
  const parsed = parseGitHubInput(rawInput);
  if (!parsed) {
    throw new Error(
      "Enter a valid GitHub repository URL (e.g. https://github.com/owner/repo) or owner/repo."
    );
  }

  const { owner, repo, branch } = parsed;
  const cacheKey = `${owner.toLowerCase()}/${repo.toLowerCase()}${branch ? `@${branch}` : ""}`;
  const onProgress = options.onProgress || (() => {});

  if (!options.bypassCache) {
    const cached = readCachedRepo(cacheKey);
    if (cached) {
      onProgress("Loaded from local cache…");
      return cached;
    }
  }

  const headers = makeHeaders();
  const hasToken = Boolean(getStoredToken());

  onProgress("Reading repository metadata…");
  const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
    headers
  });

  if (!repoRes.ok) {
    if (repoRes.status === 403) {
      const remaining = repoRes.headers.get("x-ratelimit-remaining");
      if (remaining === "0") {
        throw new Error(
          "GitHub API rate limit reached (60 req/hr unauthenticated). Add a free read-only token in Settings or try a pre-built snapshot."
        );
      }
      throw new Error(`Access forbidden for ${owner}/${repo} (HTTP 403).`);
    }
    if (repoRes.status === 404) {
      throw new Error(
        `Repository "${owner}/${repo}" was not found or is private.`
      );
    }
    throw new Error(`GitHub returned HTTP ${repoRes.status} for ${owner}/${repo}.`);
  }

  const repoInfo = await repoRes.json();
  const targetBranch = branch || repoInfo.default_branch || "main";
  const shaParam = targetBranch ? `&sha=${encodeURIComponent(targetBranch)}` : "";

  onProgress("Probing commit history span…");
  // Fetch page 1 (newest commits) + branches + tags in parallel (3 calls)
  const [page1Res, branchesRes, tagsRes] = await Promise.all([
    fetch(`https://api.github.com/repos/${owner}/${repo}/commits?per_page=100&page=1${shaParam}`, {
      headers
    }),
    fetch(`https://api.github.com/repos/${owner}/${repo}/branches?per_page=30`, {
      headers
    }).catch(() => null),
    fetch(`https://api.github.com/repos/${owner}/${repo}/tags?per_page=100`, {
      headers
    }).catch(() => null)
  ]);

  if (!page1Res.ok) {
    throw new Error(`Could not load commits for ${owner}/${repo} (HTTP ${page1Res.status}).`);
  }

  const page1Commits = await page1Res.json();
  if (!Array.isArray(page1Commits) || page1Commits.length === 0) {
    throw new Error(`Repository "${owner}/${repo}" has no commits on ${targetBranch}.`);
  }

  const lastPage = parseLastPageFromLink(page1Res.headers.get("link"));
  const rawBranches = branchesRes && branchesRes.ok ? await branchesRes.json() : [];
  const rawTags = tagsRes && tagsRes.ok ? await tagsRes.json() : [];

  const tagBySha = {};
  (Array.isArray(rawTags) ? rawTags : []).forEach(t => {
    const sha = t && t.commit && t.commit.sha;
    if (sha) {
      const short = sha.slice(0, 7);
      if (!tagBySha[short]) tagBySha[short] = [];
      tagBySha[short].push(t.name);
    }
  });

  const branchTipsBySha = {};
  (Array.isArray(rawBranches) ? rawBranches : []).forEach(b => {
    const sha = b && b.commit && b.commit.sha;
    if (sha && b.name) {
      const short = sha.slice(0, 7);
      if (!branchTipsBySha[short]) branchTipsBySha[short] = [];
      branchTipsBySha[short].push(b.name);
    }
  });

  // Collect commits into a deduplicated map keyed by short SHA
  const bySha = new Map();
  const ingestBatch = (batch, extra) => {
    (Array.isArray(batch) ? batch : []).forEach(c => {
      if (!c || !c.sha) return;
      const short = c.sha.slice(0, 7);
      const existing = bySha.get(short);
      if (!existing) {
        bySha.set(short, normalizeCommit(c, owner, tagBySha, extra));
      } else {
        if (extra.onDefaultBranch) existing.onDefaultBranch = true;
        if (!existing.branchHint && extra.branchHint) existing.branchHint = extra.branchHint;
      }
    });
  };

  let isSampled = false;
  let totalEstimatedCommits = page1Commits.length;

  if (lastPage <= 3) {
    // Small/medium repo (<= 300 commits): load 100% of the ENTIRE history!
    ingestBatch(page1Commits, { onDefaultBranch: true });
    if (lastPage > 1) {
      onProgress(`Fetching full history (${lastPage} pages)…`);
      const extraPages = [];
      for (let p = 2; p <= lastPage; p += 1) {
        extraPages.push(
          fetch(`https://api.github.com/repos/${owner}/${repo}/commits?per_page=100&page=${p}${shaParam}`, {
            headers
          })
            .then(r => (r.ok ? r.json() : []))
            .catch(() => [])
        );
      }
      const results = await Promise.all(extraPages);
      results.forEach(batch => ingestBatch(batch, { onDefaultBranch: true }));
    }
    totalEstimatedCommits = bySha.size;
  } else {
    // Large multi-year repo (> 300 commits):
    // Stratified multi-era sampling from repo creation -> present so ALL YEARS appear!
    isSampled = true;
    totalEstimatedCommits = lastPage * 100;

    // Keep the 40 most recent commits from page 1 so the recent frontier is dense & lively
    ingestBatch(page1Commits.slice(0, 40), { onDefaultBranch: true });

    const createdMs = Date.parse(repoInfo.created_at || "");
    const newestDateStr =
      page1Commits[0]?.commit?.author?.date ||
      page1Commits[0]?.commit?.committer?.date ||
      repoInfo.pushed_at;
    const oldestP1Str =
      page1Commits[page1Commits.length - 1]?.commit?.author?.date ||
      page1Commits[page1Commits.length - 1]?.commit?.committer?.date ||
      newestDateStr;

    const newestMs = Date.parse(newestDateStr) || Date.now();
    const oldestP1Ms = Date.parse(oldestP1Str) || newestMs;

    // Also probe the very oldest commits via page=lastPage (gives true root commit & birth year!)
    onProgress("Sampling multi-year history from birth to present…");
    let trueStartMs = !Number.isNaN(createdMs) ? createdMs : oldestP1Ms - 365 * 24 * 3600 * 1000;

    // Fetch lastPage (earliest commits) first or alongside time slices
    const originRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/commits?per_page=30&page=${Math.max(1, Math.floor((lastPage * 100) / 30))}${shaParam}`,
      { headers }
    )
      .then(r => (r.ok ? r.json() : []))
      .catch(() => []);

    // Fallback to exact lastPage with per_page=100 if per_page=30 overshot
    let originBatch = Array.isArray(originRes) && originRes.length ? originRes : [];
    if (originBatch.length === 0) {
      originBatch = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/commits?per_page=100&page=${lastPage}${shaParam}`,
        { headers }
      )
        .then(r => (r.ok ? r.json() : []))
        .catch(() => []);
    }

    if (originBatch.length > 0) {
      const oldestOrigin = originBatch[originBatch.length - 1];
      const originMs = Date.parse(
        oldestOrigin?.commit?.author?.date || oldestOrigin?.commit?.committer?.date || ""
      );
      if (!Number.isNaN(originMs) && originMs < trueStartMs) {
        trueStartMs = originMs;
      }
      // Keep the earliest 25 commits (true root + initial foundation!)
      ingestBatch(originBatch.slice(-25), { onDefaultBranch: true });
    }

    // Build evenly spaced time slices across the ENTIRE multi-year span (trueStartMs -> oldestP1Ms)
    const sliceCount = hasToken ? 9 : 6;
    const spanMs = Math.max(1, oldestP1Ms - trueStartMs);
    const slicePromises = [];
    for (let i = 1; i <= sliceCount; i += 1) {
      const ratio = i / (sliceCount + 1);
      const untilIso = new Date(trueStartMs + spanMs * ratio).toISOString();
      const perSlice = hasToken ? 24 : 20;
      slicePromises.push(
        fetch(
          `https://api.github.com/repos/${owner}/${repo}/commits?per_page=${perSlice}&until=${encodeURIComponent(untilIso)}${shaParam}`,
          { headers }
        )
          .then(r => (r.ok ? r.json() : []))
          .catch(() => [])
      );
    }

    const sliceBatches = await Promise.all(slicePromises);
    sliceBatches.forEach(batch => ingestBatch(batch, { onDefaultBranch: true }));
  }

  // If the default branch has very few merge commits (e.g. squash-merge repos like sglang/peft/esbuild),
  // also pull a few active non-default branches so REAL curved side branches appear on the stage!
  const currentMerges = Array.from(bySha.values()).filter(c => c.parents.length > 1).length;
  const nonDefaultBranches = (Array.isArray(rawBranches) ? rawBranches : [])
    .filter(b => b && b.name && b.name !== targetBranch && b.commit && b.commit.sha)
    .filter(b => !bySha.has(b.commit.sha.slice(0, 7)))
    .slice(0, currentMerges < 3 ? 4 : 2);

  if (nonDefaultBranches.length > 0) {
    onProgress("Tracing active side branches…");
    const branchResults = await Promise.all(
      nonDefaultBranches.map(b =>
        fetch(
          `https://api.github.com/repos/${owner}/${repo}/commits?per_page=8&sha=${encodeURIComponent(b.name)}`,
          { headers }
        )
          .then(r => (r.ok ? r.json() : []))
          .then(list => ({ name: b.name, list }))
          .catch(() => ({ name: b.name, list: [] }))
      )
    );
    branchResults.forEach(({ name, list }) => {
      if (!Array.isArray(list)) return;
      // Only keep commits on the side branch that diverge from already-known trunk commits
      const branchUnique = [];
      for (let i = 0; i < list.length; i += 1) {
        const c = list[i];
        if (!c || !c.sha) continue;
        const short = c.sha.slice(0, 7);
        if (bySha.has(short) && bySha.get(short).onDefaultBranch) break;
        branchUnique.push(c);
      }
      ingestBatch(branchUnique, { onDefaultBranch: false, branchHint: name });
    });
  }

  onProgress("Choreographing multi-year timeline…");
  // Sort chronologically (oldest -> newest), respecting parent-before-child when timestamps tie
  const chronological = Array.from(bySha.values()).sort((a, b) => {
    const ta = Date.parse(a.date) || 0;
    const tb = Date.parse(b.date) || 0;
    if (ta !== tb) return ta - tb;
    if (b.parents.includes(a.sha)) return -1;
    if (a.parents.includes(b.sha)) return 1;
    return a.sha.localeCompare(b.sha);
  });

  // Also attach release tags whose dates fall in our window if tag commit wasn't directly sampled
  const years = chronological
    .map(c => (c.date ? new Date(c.date).getUTCFullYear() : null))
    .filter(y => y && !Number.isNaN(y));
  const minYr = years.length ? Math.min(...years) : "";
  const maxYr = years.length ? Math.max(...years) : "";
  const yearSpan = minYr && maxYr ? (minYr === maxYr ? `${minYr}` : `${minYr}–${maxYr}`) : "";

  const dates = chronological.map(c => (c.date || "").slice(0, 10)).filter(Boolean);
  const merges = chronological.filter(c => c.parents.length > 1).length;
  const authors = new Set(chronological.map(c => c.author));

  const repoObj = {
    id: `live-${owner}-${repo}`,
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    title: repoInfo.name || repo,
    language: repoInfo.language || "Repository",
    tagline: repoInfo.description || `Live GitHub commit DAG for ${owner}/${repo}`,
    url: repoInfo.html_url || `https://github.com/${owner}/${repo}`,
    stars: repoInfo.stargazers_count || 0,
    defaultBranch: targetBranch,
    yearSpan,
    scopeLabel: isSampled
      ? `full history sampled (~${totalEstimatedCommits.toLocaleString()}+ commits)`
      : "entire repo",
    isSampled,
    totalEstimatedCommits,
    dateRange: dates.length ? `${dates[0]} → ${dates[dates.length - 1]}` : "",
    isLive: true,
    branchTipsBySha,
    stats: {
      commits: chronological.length,
      merges,
      contributors: authors.size,
      tags: chronological.reduce((sum, c) => sum + c.tags.length, 0)
    },
    commits: chronological
  };

  writeCachedRepo(cacheKey, repoObj);
  return repoObj;
}
