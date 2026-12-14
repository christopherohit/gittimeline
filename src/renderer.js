// Full-viewport High-DPI Canvas2D theatrical Git DAG renderer.
// Renders glowing ivory main trunk, smooth cubic-Bezier branches + muted cyan/slate labels,
// contributor geometric markers & glowing comet sparks, concentric merge rings with incoming spokes,
// unloaded dashed tails, spring-damped auto-camera + free pan/zoom, and hover hit-testing.

function evalCubicBezier(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y
  };
}

function drawPartialBezier(ctx, p0, p1, p2, p3, maxT, steps = 28) {
  const n = Math.max(4, Math.ceil(steps * maxT));
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i <= n; i += 1) {
    const t = (i / n) * maxT;
    const pt = evalCubicBezier(p0, p1, p2, p3, t);
    ctx.lineTo(pt.x, pt.y);
  }
  ctx.stroke();
}

function drawGeometricMarker(ctx, x, y, r, shape) {
  ctx.beginPath();
  if (shape === "diamond") {
    ctx.moveTo(x, y - r * 1.22);
    ctx.lineTo(x + r * 1.22, y);
    ctx.lineTo(x, y + r * 1.22);
    ctx.lineTo(x - r * 1.22, y);
    ctx.closePath();
  } else if (shape === "triangle") {
    ctx.moveTo(x, y - r * 1.25);
    ctx.lineTo(x + r * 1.18, y + r * 0.92);
    ctx.lineTo(x - r * 1.18, y + r * 0.92);
    ctx.closePath();
  } else if (shape === "square") {
    const s = r * 1.72;
    ctx.rect(x - s / 2, y - s / 2, s, s);
  } else {
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.fill();
}

export class StageRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;

    // Camera state (world X centered on screen + zoom)
    this.camX = 240;
    this.camY = 0;
    this.zoom = 1.0;
    this.targetCamX = 240;
    this.targetCamY = 0;
    this.targetZoom = 1.0;

    // Subtle ambient starfield
    this.stars = Array.from({ length: 64 }, (_, i) => ({
      rx: ((i * 73.13) % 100) / 100,
      ry: ((i * 41.77) % 100) / 100,
      r: 0.7 + ((i * 19) % 10) * 0.12,
      a: 0.08 + ((i * 29) % 10) * 0.02
    }));

    this.resize();
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = this.canvas.clientWidth || window.innerWidth;
    this.height = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
  }

  resetCamera(layout, isAmbient = false) {
    if (!layout || !layout.nodes.length) return;
    const anchorIdx = isAmbient
      ? Math.min(layout.nodes.length - 1, 16)
      : 0;
    const anchor = layout.nodes[anchorIdx];
    this.camX = anchor.x + (isAmbient ? -40 : 140);
    this.targetCamX = this.camX;
    this.camY = 0;
    this.targetCamY = 0;
    const fitZoom = layout.maxLaneAbs >= 4 ? 0.86 : 1.0;
    this.zoom = fitZoom;
    this.targetZoom = fitZoom;
  }

  panBy(dx, dy) {
    this.camX -= dx / this.zoom;
    this.camY -= dy / this.zoom;
    this.targetCamX = this.camX;
    this.targetCamY = this.camY;
  }

  zoomAt(factor) {
    const next = Math.max(0.38, Math.min(2.4, this.zoom * factor));
    this.zoom = next;
    this.targetZoom = next;
  }

  _laneGap(layout) {
    const maxL = Math.max(1, layout.maxLaneAbs || 1);
    const usableHalf = Math.min(210, this.height * 0.25);
    return Math.max(46, Math.min(82, usableHalf / Math.max(1.5, maxL)));
  }

  _worldToScreen(wx, wy) {
    return {
      x: (wx - this.camX) * this.zoom + this.width * 0.5,
      y: (wy - this.camY) * this.zoom + this.height * 0.5
    };
  }

  hitTest(layout, floatIndex, clientX, clientY) {
    if (!layout || !layout.nodes.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const laneGap = this._laneGap(layout);
    const maxIdx = Math.min(layout.nodes.length - 1, Math.floor(floatIndex));

    let best = null;
    let bestDist = 20;
    for (let i = 0; i <= maxIdx; i += 1) {
      const n = layout.nodes[i];
      const pt = this._worldToScreen(n.x, n.lane * laneGap);
      const d = Math.hypot(pt.x - mx, pt.y - my);
      if (d < bestDist) {
        bestDist = d;
        best = { node: n, screenX: pt.x, screenY: pt.y };
      }
    }
    return best;
  }

  render(state) {
    const {
      layout,
      floatIndex,
      nowMs,
      autoCamera,
      holdCamera,
      isAmbient,
      highContrast,
      noFlashes,
      showNotes,
      showMainLabel,
      showPresent,
      selectedAuthor,
      hoveredIndex
    } = state;

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Clear stage
    ctx.clearRect(0, 0, this.width, this.height);

    // Subtle atmospheric stars
    for (let i = 0; i < this.stars.length; i += 1) {
      const st = this.stars[i];
      const sx = st.rx * this.width;
      const sy = st.ry * this.height;
      ctx.fillStyle = `rgba(245, 235, 214, ${st.a})`;
      ctx.beginPath();
      ctx.arc(sx, sy, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!layout || !layout.nodes.length) {
      ctx.restore();
      return;
    }

    const nodes = layout.nodes;
    const laneGap = this._laneGap(layout);
    const maxIdx = Math.min(nodes.length - 1, Math.floor(floatIndex));
    const frac = Math.max(0, Math.min(1, floatIndex - maxIdx));

    // Active frontier world X
    const curNode = nodes[maxIdx];
    const nextNode = nodes[Math.min(nodes.length - 1, maxIdx + 1)];
    const frontierX = curNode.x + (nextNode.x - curNode.x) * frac;

    // Update spring camera when Auto camera is enabled and camera is not held still
    if (autoCamera && !holdCamera) {
      // Position the frontier slightly right of center (~62% width) so trailing history fills left
      const leadOffset = isAmbient ? 40 : (this.width * 0.13) / this.zoom;
      this.targetCamX = frontierX - leadOffset;
      this.targetCamY = 0;
      const desiredZoom = layout.maxLaneAbs >= 4 ? 0.88 : 1.0;
      this.targetZoom = desiredZoom;
      this.camX += (this.targetCamX - this.camX) * 0.085;
      this.camY += (this.targetCamY - this.camY) * 0.085;
      this.zoom += (this.targetZoom - this.zoom) * 0.06;
    }

    const baseAlpha = isAmbient ? 0.78 : 1.0;

    // 1. Subtle vertical year guide columns
    ctx.save();
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.textAlign = "left";
    for (let i = 0; i < layout.yearMarkers.length; i += 1) {
      const ym = layout.yearMarkers[i];
      if (ym.index > maxIdx + 1) continue;
      const pt = this._worldToScreen(ym.x, 0);
      if (pt.x < -80 || pt.x > this.width + 80) continue;
      ctx.strokeStyle = highContrast
        ? "rgba(255, 255, 255, 0.16)"
        : "rgba(245, 235, 214, 0.065)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pt.x, 76);
      ctx.lineTo(pt.x, this.height - 138);
      ctx.stroke();

      if (!isAmbient) {
        ctx.fillStyle = highContrast
          ? "rgba(255, 255, 255, 0.55)"
          : "rgba(147, 161, 181, 0.42)";
        ctx.fillText(ym.year, pt.x + 8, this.height - 150);
      }
    }
    ctx.restore();

    // 2. Subtle present vertical scanline
    if (showPresent && !isAmbient) {
      const pScreen = this._worldToScreen(frontierX, 0);
      ctx.save();
      const grad = ctx.createLinearGradient(0, 72, 0, this.height - 130);
      grad.addColorStop(0, "rgba(56, 189, 248, 0)");
      grad.addColorStop(0.5, "rgba(56, 189, 248, 0.24)");
      grad.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(pScreen.x, 72);
      ctx.lineTo(pScreen.x, this.height - 130);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Draw unloaded dashed history tails (for commits whose parent sits outside window)
    ctx.save();
    for (let i = 0; i <= maxIdx; i += 1) {
      const n = nodes[i];
      if (!n.hasUnloadedParent) continue;
      const pt = this._worldToScreen(n.x, n.lane * laneGap);
      if (pt.x < -120 || pt.x > this.width + 120) continue;
      ctx.strokeStyle = highContrast
        ? "rgba(226, 232, 240, 0.72)"
        : "rgba(148, 163, 184, 0.44)";
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(pt.x - 42 * this.zoom, pt.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();

    // 4. Draw DAG edges (first non-main curved branches, then glowing ivory main trunk on top)
    const activeSparks = [];
    const drawEdgePass = onlyMain => {
      for (let i = 0; i < layout.edges.length; i += 1) {
        const edge = layout.edges[i];
        if (Boolean(edge.isMainEdge) !== onlyMain) continue;
        if (edge.toIndex > maxIdx + 1) continue;

        const fromNode = nodes[edge.fromIndex];
        const toNode = nodes[edge.toIndex];
        const p0 = this._worldToScreen(fromNode.x, fromNode.lane * laneGap);
        const p3 = this._worldToScreen(toNode.x, toNode.lane * laneGap);

        // Frustum cull
        if (
          Math.max(p0.x, p3.x) < -160 ||
          Math.min(p0.x, p3.x) > this.width + 160
        ) {
          continue;
        }

        const dx = Math.max(24, p3.x - p0.x);
        const p1 = { x: p0.x + dx * 0.54, y: p0.y };
        const p2 = { x: p3.x - dx * 0.54, y: p3.y };

        // Animate currently arriving edge smoothly with fractional progress
        const isArriving = edge.toIndex === maxIdx + 1;
        const tMax = isArriving ? Math.max(0.02, frac) : 1.0;

        // Contributor spotlight dimming
        const matchesAuthor =
          !selectedAuthor ||
          toNode.author === selectedAuthor ||
          fromNode.author === selectedAuthor;
        const dimFactor = matchesAuthor ? 1.0 : 0.16;

        ctx.save();
        if (edge.isDashed) {
          ctx.setLineDash([6, 6]);
        }

        if (onlyMain) {
          // Glowing ivory first-parent main trunk
          if (!noFlashes) {
            ctx.strokeStyle = highContrast
              ? `rgba(255, 255, 255, ${0.32 * baseAlpha * dimFactor})`
              : `rgba(245, 235, 214, ${0.22 * baseAlpha * dimFactor})`;
            ctx.lineWidth = (highContrast ? 10 : 8.5) * Math.max(0.75, this.zoom);
            ctx.lineCap = "round";
            drawPartialBezier(ctx, p0, p1, p2, p3, tMax, 18);
          }

          ctx.strokeStyle = highContrast
            ? `rgba(255, 255, 255, ${0.98 * baseAlpha * dimFactor})`
            : `rgba(245, 235, 214, ${0.92 * baseAlpha * dimFactor})`;
          ctx.lineWidth = (highContrast ? 3.8 : 3.0) * Math.max(0.75, this.zoom);
          ctx.lineCap = "round";
          drawPartialBezier(ctx, p0, p1, p2, p3, tMax, 18);
        } else {
          // Smooth slate-blue/steel structural branch curves (matching GitTimeline's clean restraint)
          const curveAlpha = (highContrast ? 0.78 : 0.48) * baseAlpha * dimFactor;
          ctx.strokeStyle = edge.isMergeEdge
            ? `rgba(148, 179, 208, ${curveAlpha * 1.15})`
            : `rgba(116, 140, 168, ${curveAlpha})`;
          ctx.lineWidth = (highContrast ? 2.5 : 1.85) * Math.max(0.7, this.zoom);
          ctx.lineCap = "round";
          drawPartialBezier(ctx, p0, p1, p2, p3, tMax, 28);
        }
        ctx.restore();

        // Record travelling contributor comet spark for the active arriving commit
        if (isArriving && matchesAuthor) {
          activeSparks.push({ p0, p1, p2, p3, t: tMax, node: toNode });
        }
      }
    };

    drawEdgePass(false);
    drawEdgePass(true);

    // 5. Name the main line (`main`) floating cleanly near left side of visible trunk
    if (showMainLabel && !isAmbient && nodes.length > 0) {
      const trunkPt = this._worldToScreen(Math.max(nodes[0].x, this.camX - this.width * 0.36 / this.zoom), 0);
      ctx.save();
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = highContrast
        ? "rgba(255, 255, 255, 0.9)"
        : "rgba(245, 235, 214, 0.62)";
      ctx.textAlign = "left";
      ctx.fillText(layout.stats.defaultBranch || "main", Math.max(24, trunkPt.x), trunkPt.y - 14);
      ctx.restore();
    }

    // 6. Subtle cyan/slate branch-name labels along revealed curved side branches
    if (!isAmbient) {
      ctx.save();
      ctx.font = '500 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = "center";
      for (let i = 0; i < layout.branchLabels.length; i += 1) {
        const bl = layout.branchLabels[i];
        if (bl.index > maxIdx) continue;
        const pt = this._worldToScreen(bl.x, bl.lane * laneGap);
        if (pt.x < -80 || pt.x > this.width + 80) continue;
        const yOff = bl.lane > 0 ? 18 : -13;
        const shortLbl = bl.label.length > 26 ? `${bl.label.slice(0, 24)}…` : bl.label;
        ctx.fillStyle = highContrast
          ? "rgba(186, 230, 253, 0.96)"
          : "rgba(125, 211, 252, 0.68)";
        ctx.fillText(shortLbl, pt.x, pt.y + yOff);
      }
      ctx.restore();
    }

    // 7. Draw commit nodes, concentric merge rings + incoming spokes, and release tag beacons
    for (let i = 0; i <= maxIdx; i += 1) {
      const n = nodes[i];
      const pt = this._worldToScreen(n.x, n.lane * laneGap);
      if (pt.x < -120 || pt.x > this.width + 120) continue;

      const isCurrent = i === maxIdx;
      const isHovered = i === hoveredIndex;
      const matchesAuthor = !selectedAuthor || n.author === selectedAuthor;
      const alpha = (matchesAuthor ? 1.0 : 0.16) * baseAlpha;
      const age = maxIdx - i;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Concentric sized merge rings + incoming radial spokes
      if (n.isMerge) {
        const scale = Math.min(2.2, 1 + Math.log2(Math.max(1, n.convergeCount) + 1) * 0.42);
        const outerR = (10.5 * scale) * Math.max(0.75, this.zoom);
        const midR = outerR * 0.62;
        const pulse =
          !noFlashes && age <= 2
            ? 1 + Math.sin((nowMs || 0) * 0.008) * 0.09
            : 1;

        // Soft luminous bloom
        if (!noFlashes) {
          const bloom = ctx.createRadialGradient(pt.x, pt.y, 1, pt.x, pt.y, outerR * 1.9);
          bloom.addColorStop(0, "rgba(245, 235, 214, 0.34)");
          bloom.addColorStop(1, "rgba(245, 235, 214, 0)");
          ctx.fillStyle = bloom;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, outerR * 1.9, 0, Math.PI * 2);
          ctx.fill();
        }

        // Outer & middle concentric ivory rings
        ctx.strokeStyle = highContrast ? "#ffffff" : "rgba(245, 235, 214, 0.68)";
        ctx.lineWidth = highContrast ? 2 : 1.4;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, outerR * pulse, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = highContrast ? "#ffffff" : "rgba(245, 235, 214, 0.9)";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, midR, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle radial convergence spokes pointing into merge hub
        const spokes = Math.min(8, Math.max(2, n.convergeCount));
        ctx.strokeStyle = "rgba(245, 235, 214, 0.42)";
        ctx.lineWidth = 1;
        for (let s = 0; s < spokes; s += 1) {
          const ang = (s / spokes) * Math.PI * 2 + 0.4;
          ctx.beginPath();
          ctx.moveTo(pt.x + Math.cos(ang) * (outerR + 4), pt.y + Math.sin(ang) * (outerR + 4));
          ctx.lineTo(pt.x + Math.cos(ang) * (midR + 2), pt.y + Math.sin(ang) * (midR + 2));
          ctx.stroke();
        }

        // Core ivory dot
        ctx.fillStyle = "#f5ebd6";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 3.8 * Math.max(0.8, this.zoom), 0, Math.PI * 2);
        ctx.fill();

        // Merge callout label (`merge · N` or `N commits converge`)
        if (showNotes && !isAmbient && (age <= 8 || isHovered || n.convergeCount >= 3)) {
          const noteText =
            n.convergeCount >= 3
              ? `${n.convergeCount} commits converge`
              : `merge · ${n.convergeCount}`;
          ctx.font = '500 10.5px "JetBrains Mono", monospace';
          ctx.textAlign = "center";
          ctx.fillStyle = highContrast
            ? "#ffffff"
            : "rgba(245, 235, 214, 0.84)";
          ctx.fillText(noteText, pt.x, pt.y - outerR - 8);
        }
      } else {
        // Contributor geometric marker (circle / diamond / triangle / square)
        const baseR = (n.isMain ? 4.1 : 3.5) * Math.max(0.75, this.zoom);
        const r = isHovered ? baseR * 1.55 : isCurrent ? baseR * 1.35 : baseR;

        if (!noFlashes && (isCurrent || isHovered || age === 1)) {
          const glow = ctx.createRadialGradient(pt.x, pt.y, 1, pt.x, pt.y, r * 3.8);
          glow.addColorStop(0, n.authorColor);
          glow.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = glow;
          ctx.globalAlpha = alpha * 0.45;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r * 3.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = alpha;
        }

        ctx.fillStyle = n.authorColor;
        drawGeometricMarker(ctx, pt.x, pt.y, r, n.authorShape);

        if (isCurrent || isHovered) {
          ctx.strokeStyle = "#f5ebd6";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r + 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Release tag gold beacon & pill
      if (n.tags.length > 0 && !isAmbient) {
        const tagY = pt.y - 26;
        ctx.fillStyle = "#fbbf24";
        drawGeometricMarker(ctx, pt.x, tagY, 4.5, "diamond");

        ctx.font = '600 10.5px "JetBrains Mono", monospace';
        const tagText = n.tags[0];
        const tw = ctx.measureText(tagText).width + 14;
        ctx.fillStyle = "rgba(251, 191, 36, 0.16)";
        ctx.strokeStyle = "rgba(251, 191, 36, 0.65)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(pt.x - tw / 2, tagY - 24, tw, 18, 9);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#fde68a";
        ctx.textAlign = "center";
        ctx.fillText(tagText, pt.x, tagY - 12);
      }

      ctx.restore();
    }

    // 8. Draw active glowing comet sparks racing along arriving edges!
    for (let i = 0; i < activeSparks.length; i += 1) {
      const sp = activeSparks[i];
      const head = evalCubicBezier(sp.p0, sp.p1, sp.p2, sp.p3, sp.t);
      ctx.save();
      ctx.globalAlpha = baseAlpha;

      // Luminous fading comet tail behind spark
      if (!noFlashes) {
        const tailSteps = 10;
        for (let k = 1; k <= tailSteps; k += 1) {
          const tt = Math.max(0, sp.t - k * 0.032);
          const tp = evalCubicBezier(sp.p0, sp.p1, sp.p2, sp.p3, tt);
          ctx.fillStyle = sp.node.authorColor;
          ctx.globalAlpha = baseAlpha * (1 - k / (tailSteps + 1)) * 0.55;
          ctx.beginPath();
          ctx.arc(tp.x, tp.y, Math.max(1.2, 4.5 - k * 0.32), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Glowing spark halo + crisp contributor shape head
      ctx.globalAlpha = baseAlpha;
      if (!noFlashes) {
        const halo = ctx.createRadialGradient(head.x, head.y, 1, head.x, head.y, 18);
        halo.addColorStop(0, "#ffffff");
        halo.addColorStop(0.35, sp.node.authorColor);
        halo.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(head.x, head.y, 18, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#ffffff";
      drawGeometricMarker(ctx, head.x, head.y, 4.6, sp.node.authorShape);
      ctx.restore();
    }

    ctx.restore();
  }
}

/**
 * Draw the full-width bottom scrubber track dotted with individual commit beats,
 * landmark triangles (merges & tags), and current progress needle.
 */
export function renderScrubber(canvas, layout, floatIndex, highContrast = false) {
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 600;
  const h = canvas.clientHeight || 38;
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const pad = 12;
  const trackW = Math.max(20, w - pad * 2);
  const cy = h * 0.42;
  const maxN = Math.max(1, (layout?.nodes?.length || 1) - 1);
  const pct = Math.max(0, Math.min(1, floatIndex / maxN));

  // Base track
  ctx.strokeStyle = highContrast
    ? "rgba(255, 255, 255, 0.38)"
    : "rgba(245, 235, 214, 0.16)";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(pad, cy);
  ctx.lineTo(pad + trackW, cy);
  ctx.stroke();

  // Played portion
  ctx.strokeStyle = highContrast ? "#ffffff" : "rgba(245, 235, 214, 0.78)";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(pad, cy);
  ctx.lineTo(pad + trackW * pct, cy);
  ctx.stroke();

  // Beat dots for commits & landmark triangles for merges/tags
  if (layout && layout.nodes.length > 0) {
    const nodes = layout.nodes;
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i];
      const x = pad + (i / maxN) * trackW;
      const reached = i <= floatIndex;

      if (n.tags.length > 0) {
        ctx.fillStyle = reached ? "#fbbf24" : "rgba(251, 191, 36, 0.45)";
        ctx.beginPath();
        ctx.moveTo(x, cy - 11);
        ctx.lineTo(x + 4, cy - 5);
        ctx.lineTo(x - 4, cy - 5);
        ctx.closePath();
        ctx.fill();
      } else if (n.isMerge) {
        ctx.fillStyle = reached ? "#38bdf8" : "rgba(56, 189, 248, 0.42)";
        ctx.beginPath();
        ctx.moveTo(x, cy - 10);
        ctx.lineTo(x + 3.6, cy - 4.5);
        ctx.lineTo(x - 3.6, cy - 4.5);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = reached
          ? "rgba(245, 235, 214, 0.85)"
          : "rgba(147, 161, 181, 0.34)";
        ctx.beginPath();
        ctx.arc(x, cy, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Crisp multi-year tick labels below track
    const yms = layout.yearMarkers || [];
    if (yms.length > 0) {
      ctx.font = '500 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = "left";
      let lastLabelX = -999;
      for (let i = 0; i < yms.length; i += 1) {
        const ym = yms[i];
        const tx = pad + (ym.index / maxN) * trackW;
        if (tx - lastLabelX < 42) continue;
        lastLabelX = tx;
        ctx.strokeStyle = highContrast
          ? "rgba(255, 255, 255, 0.45)"
          : "rgba(147, 161, 181, 0.32)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tx, cy + 3);
        ctx.lineTo(tx, cy + 8);
        ctx.stroke();

        ctx.fillStyle = highContrast
          ? "rgba(255, 255, 255, 0.88)"
          : "rgba(147, 161, 181, 0.78)";
        const drawX = Math.min(w - 34, tx);
        ctx.fillText(ym.year, drawX, h - 3);
      }
    }
  }

  // Playhead needle & glowing knob
  const headX = pad + trackW * pct;
  ctx.fillStyle = "#f4e8d1";
  ctx.beginPath();
  ctx.arc(headX, cy, 5.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#080b10";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.restore();
}
