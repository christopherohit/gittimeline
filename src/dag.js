// Pure Git commit DAG layout, branch-tip labeling, narrative choreography,
// and ambient procedural demo generator for standalone GitTimeline.

export const CONTRIBUTOR_PALETTE = [
  "#38bdf8", // sky cyan
  "#f59e0b", // warm amber
  "#a78bfa", // soft violet
  "#34d399", // emerald
  "#fb7185", // rose coral
  "#2dd4bf", // seafoam teal
  "#fb923c", // warm orange
  "#60a5fa", // periwinkle blue
  "#e879f9", // orchid
  "#facc15"  // warm gold
];

export const CONTRIBUTOR_SHAPES = [
  "circle",
  "diamond",
  "triangle",
  "square"
];

const MONTHS_SHORT = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"
];

const MONTHS_FULL = [
  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
  "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"
];

export function formatMonthYear(isoDate, full = true) {
  if (!isoDate) return "";
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return String(isoDate).slice(0, 7);
  const arr = full ? MONTHS_FULL : MONTHS_SHORT;
  return `${arr[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function formatDateShort(isoDate) {
  if (!isoDate) return "";
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return String(isoDate).slice(0, 10);
  const mon = MONTHS_SHORT[d.getUTCMonth()];
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${mon} ${day}, ${d.getUTCFullYear()}`;
}

export function formatClock(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function parseBranchFromMergeMessage(msg) {
  if (!msg) return null;
  const prMatch = msg.match(/Merge pull request #\d+ from [^/\s]+\/([^\s]+)/i);
  if (prMatch) return prMatch[1];
  const brMatch = msg.match(/Merge (?:remote-tracking )?branch ['"`]([^'"`]+)['"`]/i);
  if (brMatch) return brMatch[1].replace(/^origin\//, "");
  return null;
}

function formatSpanGap(days) {
  if (days >= 330) {
    const yrs = Math.round(days / 365);
    return yrs === 1 ? "1 year" : `${yrs} years`;
  }
  if (days >= 45) {
    const mos = Math.round(days / 30);
    return mos === 1 ? "1 month" : `${mos} months`;
  }
  const wks = Math.max(2, Math.round(days / 7));
  return `${wks} weeks`;
}

/**
 * Reconstruct a balanced first-parent trunk + signed branch lanes +
 * narrative choreography timeline from a chronological commit array (`oldest -> newest`).
 */
export function buildDagLayout(commits, options = {}) {
  const branchTipsBySha = options.branchTipsBySha || {};
  const defaultBranch = options.defaultBranch || "main";
  const lengthPreset = options.lengthPreset || "natural";

  if (!commits || commits.length === 0) {
    return {
      nodes: [],
      edges: [],
      events: [],
      landmarks: [],
      contributors: [],
      branchLabels: [],
      yearMarkers: [],
      maxLaneAbs: 1,
      totalWidth: 640,
      durationSec: 24,
      stats: {
        commits: 0,
        merges: 0,
        roots: 0,
        threads: 0,
        tags: 0,
        defaultBranch
      }
    };
  }

  const indexBySha = new Map();
  commits.forEach((c, idx) => {
    indexBySha.set(c.sha, idx);
    if (c.sha && c.sha.length > 7) {
      indexBySha.set(c.sha.slice(0, 7), idx);
    }
  });

  // Track children so we know when a branch lane closes & which trunk heads exist
  const childrenByIdx = commits.map(() => []);
  commits.forEach((c, idx) => {
    (c.parents || []).forEach(pSha => {
      const pIdx = indexBySha.get(pSha);
      if (pIdx !== undefined) {
        childrenByIdx[pIdx].push(idx);
      }
    });
  });

  // 1. Identify first-parent main trunk.
  //    In multi-era sampled repos, default-branch slices may have unloaded gaps between eras:
  //    walk first-parent backward from HEAD AND from every local head marked `onDefaultBranch`
  //    so all sampled years remain on the ivory main spine connected by dashed bridges.
  const mainSet = new Set();
  const hasExplicitDefaultFlags = commits.some(c => c.onDefaultBranch === true);
  const trunkSeeds = [];
  if (hasExplicitDefaultFlags) {
    commits.forEach((c, idx) => {
      if (!c.onDefaultBranch) return;
      const hasDefaultChild = childrenByIdx[idx].some(ch => commits[ch].onDefaultBranch);
      if (!hasDefaultChild) trunkSeeds.push(idx);
    });
  }
  if (trunkSeeds.length === 0) {
    trunkSeeds.push(commits.length - 1);
  }

  trunkSeeds.forEach(seed => {
    let cursor = seed;
    let guard = 0;
    while (cursor !== undefined && !mainSet.has(cursor) && guard <= commits.length) {
      mainSet.add(cursor);
      guard += 1;
      const parents = commits[cursor].parents || [];
      if (parents.length === 0) break;
      const nextIdx = indexBySha.get(parents[0]);
      if (nextIdx === undefined) break;
      cursor = nextIdx;
    }
  });

  // 2. Assign contributor color & distinct geometric shape deterministically
  const contributorMeta = new Map();
  const contributorCounts = new Map();
  commits.forEach(c => {
    const name = c.author || "author";
    contributorCounts.set(name, (contributorCounts.get(name) || 0) + 1);
    if (!contributorMeta.has(name)) {
      const idx = contributorMeta.size;
      contributorMeta.set(name, {
        color: CONTRIBUTOR_PALETTE[idx % CONTRIBUTOR_PALETTE.length],
        shape: CONTRIBUTOR_SHAPES[idx % CONTRIBUTOR_SHAPES.length]
      });
    }
  });

  // 3. Assign signed lanes: lane 0 = glowing ivory main trunk;
  //    side branches alternate +1, -1, +2, -2, +3, -3, +4, -4 reusing freed lanes.
  const laneOrder = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5];
  const activeLaneOwner = new Map(); // lane -> last node index occupying it
  const nodeLane = new Array(commits.length).fill(0);
  const activeBranchesAtNode = new Array(commits.length).fill(1);
  const convergeSizeByIdx = new Array(commits.length).fill(0);
  const inferredBranchNameByIdx = new Map();
  let maxLaneAbs = 1;
  let threadCount = 1;

  commits.forEach((c, idx) => {
    if (mainSet.has(idx)) {
      nodeLane[idx] = 0;
      if ((c.parents || []).length > 1) {
        const mergeBranchName = parseBranchFromMergeMessage(c.message);
        let converged = 0;
        const visited = new Set();
        const stack = [];
        c.parents.slice(1).forEach(pSha => {
          const pIdx = indexBySha.get(pSha);
          if (pIdx !== undefined) {
            stack.push(pIdx);
            if (mergeBranchName && !inferredBranchNameByIdx.has(pIdx)) {
              inferredBranchNameByIdx.set(pIdx, mergeBranchName);
            }
          }
        });
        while (stack.length > 0 && visited.size < 128) {
          const cur = stack.pop();
          if (visited.has(cur) || mainSet.has(cur)) continue;
          visited.add(cur);
          converged += 1;
          (commits[cur].parents || []).forEach(gpSha => {
            const gpIdx = indexBySha.get(gpSha);
            if (gpIdx !== undefined && !mainSet.has(gpIdx)) {
              stack.push(gpIdx);
            }
          });
        }
        convergeSizeByIdx[idx] = Math.max(converged, c.parents.length - 1);

        // Release merged branch lanes if no future non-main children continue them
        c.parents.slice(1).forEach(pSha => {
          const pIdx = indexBySha.get(pSha);
          if (pIdx !== undefined && nodeLane[pIdx] !== 0) {
            const lane = nodeLane[pIdx];
            const stillHasFutureChild = childrenByIdx[pIdx].some(
              ch => ch > idx && !mainSet.has(ch)
            );
            if (!stillHasFutureChild && activeLaneOwner.get(lane) === pIdx) {
              activeLaneOwner.delete(lane);
            }
          }
        });
      }
      activeBranchesAtNode[idx] = 1 + activeLaneOwner.size;
      return;
    }

    // Non-main commit: inherit parent's non-zero lane if still active
    let assignedLane = null;
    const parents = c.parents || [];
    for (let i = 0; i < parents.length; i += 1) {
      const pIdx = indexBySha.get(parents[i]);
      if (pIdx !== undefined && nodeLane[pIdx] !== 0) {
        const candidate = nodeLane[pIdx];
        if (activeLaneOwner.get(candidate) === pIdx) {
          assignedLane = candidate;
          break;
        }
      }
    }

    if (assignedLane === null) {
      assignedLane =
        laneOrder.find(l => !activeLaneOwner.has(l)) ||
        (idx % 2 === 0 ? 4 : -4);
      threadCount += 1;
    }

    nodeLane[idx] = assignedLane;
    activeLaneOwner.set(assignedLane, idx);
    maxLaneAbs = Math.max(maxLaneAbs, Math.abs(assignedLane));
    activeBranchesAtNode[idx] = 1 + activeLaneOwner.size;
  });

  // 4. Horizontal spacing (X coordinates) & non-linear beat weights for pacing
  const BASE_STEP = commits.length > 120 ? 46 : commits.length > 60 ? 56 : 68;
  const PADDING_X = 96;
  let runningX = PADDING_X;
  const yearMarkers = [];
  let lastYear = null;

  const nodes = commits.map((c, idx) => {
    const isMain = mainSet.has(idx);
    const rawParents = c.parents || [];
    const parentIndices = rawParents
      .map(sha => indexBySha.get(sha))
      .filter(v => v !== undefined);
    const hasUnloadedParent = rawParents.length > parentIndices.length;
    const isRoot = rawParents.length === 0;
    const isMerge = rawParents.length > 1;
    const tags = c.tags || [];
    const hasTags = tags.length > 0;

    // Detect quiet dormancy spans between consecutive commits
    let gapDays = 0;
    if (idx > 0 && commits[idx - 1].date && c.date) {
      const prevMs = Date.parse(commits[idx - 1].date);
      const curMs = Date.parse(c.date);
      if (!Number.isNaN(prevMs) && !Number.isNaN(curMs) && curMs > prevMs) {
        gapDays = (curMs - prevMs) / (1000 * 60 * 60 * 24);
      }
    }

    if (idx > 0) {
      const mergePad = isMerge ? 24 : 0;
      const tagPad = hasTags ? 16 : 0;
      const dormancyPad = gapDays >= 21 ? Math.min(46, 16 + Math.log2(gapDays / 14) * 14) : 0;
      runningX += BASE_STEP + mergePad + tagPad + dormancyPad;
    }

    const dObj = c.date ? new Date(c.date) : null;
    const yr = dObj && !Number.isNaN(dObj.getTime()) ? dObj.getUTCFullYear() : null;
    if (yr && yr !== lastYear) {
      yearMarkers.push({ year: String(yr), x: runningX, index: idx });
      lastYear = yr;
    }

    const author = c.author || "author";
    const meta = contributorMeta.get(author) || { color: "#38bdf8", shape: "circle" };
    const explicitBranches = branchTipsBySha[c.sha] || branchTipsBySha[c.sha.slice(0, 7)] || [];
    const branchLabel =
      c.branchHint ||
      explicitBranches.find(b => b !== defaultBranch) ||
      inferredBranchNameByIdx.get(idx) ||
      null;

    // Choreographic beat weight (merges, tags & dormancy get slightly more stage time)
    let weight = 1.0;
    if (isMerge) weight += Math.min(1.6, 0.55 + convergeSizeByIdx[idx] * 0.12);
    if (hasTags) weight += 0.9;
    if (gapDays >= 21) weight += 0.7;

    return {
      index: idx,
      sha: c.sha.slice(0, 7),
      fullSha: c.sha,
      x: runningX,
      lane: nodeLane[idx],
      isMain,
      isMerge,
      isRoot,
      hasUnloadedParent,
      parentCount: rawParents.length,
      parentIndices,
      convergeCount: convergeSizeByIdx[idx],
      gapDays,
      openBranches: activeBranchesAtNode[idx],
      date: c.date || "",
      dateLabel: formatDateShort(c.date),
      monthLabel: formatMonthYear(c.date, true),
      monthShort: formatMonthYear(c.date, false),
      author,
      authorColor: meta.color,
      authorShape: meta.shape,
      message: c.message || "(no commit message)",
      tags,
      branchLabel,
      weight,
      showTimeSec: 0
    };
  });

  // Compute target performance duration from preset & commit count
  const presetMult =
    lengthPreset === "brief" ? 0.52 : lengthPreset === "extended" ? 1.85 : 1.0;
  const baseNaturalSec = Math.max(22, Math.min(68, 18 + nodes.length * 0.45));
  const durationSec = Math.max(12, Math.round(baseNaturalSec * presetMult));

  const totalWeight = nodes.reduce((sum, n, i) => (i === 0 ? sum : sum + n.weight), 0) || 1;
  let accW = 0;
  nodes.forEach((n, i) => {
    if (i === 0) {
      n.showTimeSec = 0;
    } else {
      accW += n.weight;
      n.showTimeSec = (accW / totalWeight) * durationSec;
    }
  });

  // 5. Build directed DAG edges (including dashed bridges across sampled multi-year gaps)
  const edges = [];
  nodes.forEach(node => {
    if (node.parentIndices.length === 0 && node.index > 0) {
      const prevMain = [...nodes.slice(0, node.index)].reverse().find(n => n.isMain);
      if (prevMain) {
        edges.push({
          fromIndex: prevMain.index,
          toIndex: node.index,
          isMainEdge: node.isMain,
          isMergeEdge: false,
          isDashed: true,
          color: node.isMain ? "#f5ebd6" : node.authorColor
        });
      }
      return;
    }

    node.parentIndices.forEach((pIdx, pPos) => {
      const parentNode = nodes[pIdx];
      const isMainEdge = node.isMain && parentNode.isMain && pPos === 0;
      const isMergeEdge = node.isMerge && pPos > 0;
      edges.push({
        fromIndex: pIdx,
        toIndex: node.index,
        isMainEdge,
        isMergeEdge,
        isDashed: false,
        color: isMainEdge
          ? "#f5ebd6"
          : isMergeEdge
          ? parentNode.authorColor
          : node.authorColor
      });
    });
  });

  // Collect concise non-overlapping branch labels for canvas rendering
  const branchLabels = [];
  const usedBranchNames = new Set();
  nodes.forEach(n => {
    if (!n.isMain && n.branchLabel && !usedBranchNames.has(n.branchLabel)) {
      usedBranchNames.add(n.branchLabel);
      branchLabels.push({
        index: n.index,
        x: n.x,
        lane: n.lane,
        label: n.branchLabel
      });
    }
  });

  // 6. Curate rich prose narrative events & landmarks
  const events = [];
  const landmarks = [];
  nodes.forEach(node => {
    if (node.index === 0) {
      events.push({
        kind: "Root",
        index: node.index,
        timeSec: node.showTimeSec,
        sha: node.sha,
        dateLabel: node.dateLabel,
        title: node.message,
        meta: `History opens · ${node.author}`
      });
      landmarks.push(node.index);
    }

    if (node.gapDays >= 21) {
      const spanText = formatSpanGap(node.gapDays);
      const prevDate = nodes[node.index - 1]?.monthShort || "";
      events.push({
        kind: "Dormancy",
        index: node.index,
        timeSec: node.showTimeSec,
        sha: node.sha,
        dateLabel: node.dateLabel,
        title: `Quiet span of ${spanText} passes — renewed activity`,
        meta: prevDate ? `Dormancy from ${prevDate} · ${node.openBranches} branches open` : "Renewed activity"
      });
      landmarks.push(node.index);
    }

    if (node.tags.length > 0) {
      events.push({
        kind: "Tag",
        index: node.index,
        timeSec: node.showTimeSec,
        sha: node.sha,
        dateLabel: node.dateLabel,
        title: `Release ${node.tags.join(", ")} — ${node.message}`,
        meta: `Release tag · ${node.author}`
      });
      landmarks.push(node.index);
    } else if (node.isMerge) {
      const convergeText =
        node.convergeCount === 1
          ? "1 commit converges"
          : `${node.convergeCount} commits converge`;
      events.push({
        kind: "Merge",
        index: node.index,
        timeSec: node.showTimeSec,
        sha: node.sha,
        dateLabel: node.dateLabel,
        title: node.message,
        meta: `Major merge · ${convergeText}${node.branchLabel ? ` (${node.branchLabel})` : ""}`
      });
      landmarks.push(node.index);
    } else if (!node.isMain && node.parentIndices.some(p => nodes[p].isMain)) {
      events.push({
        kind: "Branch",
        index: node.index,
        timeSec: node.showTimeSec,
        sha: node.sha,
        dateLabel: node.dateLabel,
        title: node.message,
        meta: `Branch diverges${node.branchLabel ? ` · ${node.branchLabel}` : ""} · ${node.author}`
      });
    } else if (node.index === nodes.length - 1 && node.index > 0) {
      events.push({
        kind: "Latest",
        index: node.index,
        timeSec: node.showTimeSec,
        sha: node.sha,
        dateLabel: node.dateLabel,
        title: node.message,
        meta: `Present HEAD · ${node.author}`
      });
      landmarks.push(node.index);
    }
  });

  const uniqueLandmarks = Array.from(new Set(landmarks)).sort((a, b) => a - b);

  const contributors = Array.from(contributorCounts.entries())
    .map(([name, count]) => ({
      name,
      count,
      color: contributorMeta.get(name).color,
      shape: contributorMeta.get(name).shape
    }))
    .sort((a, b) => b.count - a.count);

  const roots = nodes.filter(n => n.isRoot).length || 1;
  const merges = nodes.filter(n => n.isMerge).length;
  const tagCount = nodes.reduce((sum, n) => sum + n.tags.length, 0);

  return {
    nodes,
    edges,
    events,
    landmarks: uniqueLandmarks,
    contributors,
    branchLabels,
    yearMarkers,
    maxLaneAbs,
    totalWidth: runningX + PADDING_X,
    durationSec,
    stats: {
      commits: nodes.length,
      merges,
      roots,
      threads: threadCount,
      tags: tagCount,
      defaultBranch
    }
  };
}

/**
 * Describe what is happening at the current progress index for the theatrical status line.
 */
export function describeStageBeat(layout, floatIndex) {
  if (!layout || !layout.nodes.length) return "";
  const idx = Math.max(0, Math.min(layout.nodes.length - 1, Math.floor(floatIndex)));
  const n = layout.nodes[idx];
  const branchText =
    n.openBranches === 1 ? "1 branch open" : `${n.openBranches} branches open`;

  if (idx === 0) {
    return `THE SHOW BEGINS · First commit lands on ${layout.stats.defaultBranch}`;
  }
  if (idx === layout.nodes.length - 1) {
    return `THE PRESENT · ${layout.stats.commits} commits · ${layout.stats.merges} merges · ${branchText}`;
  }
  if (n.tags.length > 0) {
    return `RELEASE ${n.tags[0]} · ${n.message.slice(0, 64)} · ${branchText}`;
  }
  if (n.isMerge) {
    const cLabel =
      n.convergeCount === 1
        ? "1 commit converges"
        : `${n.convergeCount} commits converge`;
    return `MERGE · ${cLabel} into ${layout.stats.defaultBranch} · ${branchText}`;
  }
  if (n.gapDays >= 21) {
    return `RENEWED ACTIVITY · Quiet span of ${formatSpanGap(n.gapDays)} passes · ${branchText}`;
  }
  if (!n.isMain) {
    return `SIDE BRANCH${n.branchLabel ? ` (${n.branchLabel})` : ""} · ${n.author} · ${branchText}`;
  }
  return `MAIN LINE · ${n.author} commits · ${branchText}`;
}

/**
 * Build a downloadable plain-text performance transcript.
 */
export function buildTranscript(repo, layout) {
  const header = [
    `GitTimeline Transcript — ${repo.fullName}`,
    `Repository: ${repo.url}`,
    `Span: ${repo.dateRange || "Recent history"} | Commits: ${layout.stats.commits} | Merges: ${layout.stats.merges} | Contributors: ${layout.contributors.length}`,
    "=".repeat(82),
    ""
  ];
  const lines = layout.nodes.map((n, idx) => {
    const t = formatClock(n.showTimeSec);
    const kind = n.tags.length
      ? `[TAG ${n.tags.join(",")}]`
      : n.isMerge
      ? `[MERGE · ${n.convergeCount}]`
      : n.isMain
      ? "[MAIN]"
      : `[BRANCH${n.branchLabel ? ` ${n.branchLabel}` : ""}]`;
    return `${t}  #${String(idx + 1).padStart(3, "0")}  ${n.dateLabel.padEnd(13, " ")}  ${n.sha}  ${kind.padEnd(16, " ")}  ${n.author} — ${n.message}`;
  });
  return [...header, ...lines, ""].join("\n");
}

/**
 * Deterministic procedural repository history rendered behind the Landing screen.
 */
export function generateAmbientDemoRepo() {
  const authors = ["ada", "linus", "grace", "alan", "margaret"];
  const branches = [
    "feat/triton-kv-cache",
    "exp/attention-sink",
    "refactor/dag-layout",
    "docs/visual-stage",
    "perf/zero-copy-io",
    "feat/audio-sync"
  ];
  const commits = [];
  let seq = 1;
  let ts = Date.UTC(2024, 2, 10, 9, 0, 0);
  const shaOf = n => `d${String(n).padStart(6, "0")}`;

  const add = (parents, authorIdx, message, daysStep = 6, tags = []) => {
    ts += daysStep * 24 * 3600 * 1000;
    const sha = shaOf(seq++);
    commits.push({
      sha,
      parents,
      date: new Date(ts).toISOString(),
      author: authors[authorIdx % authors.length],
      message,
      tags
    });
    return sha;
  };

  let mainHead = add([], 0, "Initial repository scaffold");
  mainHead = add([mainHead], 1, "Add core DAG layout kernel", 5);

  for (let cycle = 0; cycle < 6; cycle += 1) {
    const brName = branches[cycle % branches.length];
    let b1 = add([mainHead], cycle + 1, `Start ${brName}`, 4);
    b1 = add([b1], cycle + 2, `Implement core pass for ${brName}`, 5);
    if (cycle % 2 === 0) {
      let b2 = add([mainHead], cycle + 3, `Parallel spike on ${branches[(cycle + 3) % branches.length]}`, 3);
      mainHead = add([mainHead], cycle, "Maintain trunk & CI stability", 4);
      b1 = add([b1], cycle + 1, `Add regression tests for ${brName}`, 5);
      b2 = add([b2], cycle + 3, "Refine memory bounds", 4);
      mainHead = add(
        [mainHead, b1],
        cycle,
        `Merge pull request #${10 + cycle * 3} from demo/${brName}`,
        6,
        cycle === 2 ? ["v1.0.0"] : cycle === 5 ? ["v2.0.0"] : []
      );
      mainHead = add(
        [mainHead, b2],
        cycle + 2,
        `Merge branch '${branches[(cycle + 3) % branches.length]}'`,
        8
      );
    } else {
      b1 = add([b1], cycle + 4, `Polish edge cases in ${brName}`, 6);
      mainHead = add([mainHead], cycle, "Update benchmarks", 10);
      mainHead = add(
        [mainHead, b1],
        cycle + 1,
        `Merge pull request #${12 + cycle * 3} from demo/${brName}`,
        7
      );
    }
  }

  return {
    id: "ambient-demo",
    owner: "demo",
    repo: "ambient-history",
    fullName: "demo/ambient-history",
    title: "Generated Ambient Demo",
    defaultBranch: "main",
    url: "https://github.com/christopherohit/gittimeline",
    dateRange: "2024 → 2026",
    commits,
    branchTipsBySha: {}
  };
}
