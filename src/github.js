// Client-side GitHub REST API fetcher + localStorage response cache.
// Supports any public GitHub URL (`https://github.com/owner/repo`, `.git`, `/tree/...`, or `owner/repo`).

const CACHE_PREFIX = "gittimeline_cache_v1:";
const TOKEN_STORAGE_KEY = "gittimeline_gh_pat_v1";

export function parseGitHubInput(rawInput) {
  let s = (rawInput || "").trim();
  if (!s) return null;

  // Allow pasting full URLs including /tree/branch, /commits, query params, or .git suffix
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
      if (k && k.startsWith(CACHE_PREFIX)) toRemove.push(k);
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

/**
 * Fetch any public GitHub repository's commits, branches & tags live in the browser.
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
  const token = getStoredToken();
  const maxPages = token ? 3 : 2; // up to 200 commits unauthenticated, 300 with PAT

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

  onProgress("Fetching commit history…");
  const rawCommits = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const shaParam = targetBranch ? `&sha=${encodeURIComponent(targetBranch)}` : "";
    const url = `https://api.github.com/repos/${owner}/${repo}/commits?per_page=100&page=${page}${shaParam}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      if (page === 1) {
        throw new Error(`Could not load commits for ${owner}/${repo} (HTTP ${res.status}).`);
      }
      break;
    }
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    rawCommits.push(...batch);
    if (batch.length < 100) break;
    onProgress(`Fetched ${rawCommits.length} commits…`);
  }

  if (rawCommits.length === 0) {
    throw new Error(`Repository "${owner}/${repo}" has no commits on ${targetBranch}.`);
  }

  onProgress("Resolving branches & releases…");
  const [branchesRes, tagsRes] = await Promise.all([
    fetch(`https://api.github.com/repos/${owner}/${repo}/branches?per_page=40`, {
      headers
    }).catch(() => null),
    fetch(`https://api.github.com/repos/${owner}/${repo}/tags?per_page=40`, {
      headers
    }).catch(() => null)
  ]);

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

  onProgress("Choreographing timeline…");
  const seen = new Set();
  const chronological = [];
  for (let i = rawCommits.length - 1; i >= 0; i -= 1) {
    const c = rawCommits[i];
    if (!c || !c.sha || seen.has(c.sha)) continue;
    seen.add(c.sha);
    const shortSha = c.sha.slice(0, 7);
    const cInfo = c.commit || {};
    const authorObj = cInfo.author || {};
    const ghAuthor = c.author || {};
    let msg = (cInfo.message || "").split("\n")[0].trim();
    if (msg.length > 108) msg = `${msg.slice(0, 105)}...`;
    chronological.push({
      sha: shortSha,
      parents: (c.parents || []).map(p => p.sha.slice(0, 7)),
      date: authorObj.date || "",
      author: ghAuthor.login || authorObj.name || owner,
      message: msg,
      tags: tagBySha[shortSha] || []
    });
  }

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
