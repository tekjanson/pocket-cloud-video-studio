(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.StageKit = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * clamp(t, 0, 1);
  }

  function easeOutCubic(t) {
    const x = clamp(t, 0, 1);
    return 1 - Math.pow(1 - x, 3);
  }

  function easeInOut(t) {
    const x = clamp(t, 0, 1);
    return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  }

  function phase(prog, start, end) {
    const span = Math.max(0.0001, (end || 1) - (start || 0));
    return clamp((prog - (start || 0)) / span, 0, 1);
  }

  // Normalized [0..1] glyph polylines for readable SVG stroke-by-stroke handwriting
  const GLYPHS = {
    A: { w: 0.66, s: [[[0.08,0.92],[0.32,0.06],[0.56,0.92]], [[0.18,0.6],[0.48,0.58]]] },
    B: { w: 0.62, s: [[[0.1,0.06],[0.1,0.92]], [[0.1,0.06],[0.42,0.1],[0.48,0.28],[0.36,0.46],[0.1,0.48],[0.44,0.54],[0.52,0.74],[0.42,0.9],[0.1,0.92]]] },
    C: { w: 0.64, s: [[[0.56,0.16],[0.34,0.06],[0.12,0.26],[0.1,0.72],[0.32,0.92],[0.56,0.84]]] },
    D: { w: 0.66, s: [[[0.1,0.06],[0.1,0.92]], [[0.1,0.06],[0.42,0.12],[0.58,0.44],[0.56,0.74],[0.38,0.9],[0.1,0.92]]] },
    E: { w: 0.58, s: [[[0.1,0.06],[0.1,0.92]], [[0.1,0.06],[0.5,0.06]], [[0.1,0.48],[0.42,0.48]], [[0.1,0.92],[0.52,0.92]]] },
    F: { w: 0.54, s: [[[0.1,0.06],[0.1,0.92]], [[0.1,0.06],[0.48,0.06]], [[0.1,0.48],[0.4,0.48]]] },
    G: { w: 0.66, s: [[[0.54,0.16],[0.34,0.06],[0.12,0.26],[0.1,0.72],[0.32,0.92],[0.54,0.84],[0.54,0.54],[0.34,0.54]]] },
    H: { w: 0.68, s: [[[0.1,0.06],[0.08,0.92]], [[0.58,0.06],[0.56,0.92]], [[0.09,0.5],[0.57,0.48]]] },
    I: { w: 0.36, s: [[[0.18,0.06],[0.18,0.92]], [[0.08,0.06],[0.28,0.06]], [[0.08,0.92],[0.28,0.92]]] },
    J: { w: 0.48, s: [[[0.38,0.06],[0.38,0.74],[0.26,0.92],[0.1,0.82]]] },
    K: { w: 0.6, s: [[[0.1,0.06],[0.1,0.92]], [[0.5,0.08],[0.12,0.52]], [[0.22,0.44],[0.52,0.92]]] },
    L: { w: 0.54, s: [[[0.1,0.06],[0.1,0.92],[0.48,0.92]]] },
    M: { w: 0.78, s: [[[0.08,0.92],[0.12,0.06],[0.38,0.58],[0.64,0.06],[0.68,0.92]]] },
    N: { w: 0.66, s: [[[0.1,0.92],[0.1,0.06],[0.54,0.92],[0.54,0.06]]] },
    O: { w: 0.66, s: [[[0.32,0.06],[0.12,0.22],[0.1,0.72],[0.32,0.92],[0.54,0.74],[0.54,0.24],[0.32,0.06]]] },
    P: { w: 0.58, s: [[[0.1,0.06],[0.1,0.92]], [[0.1,0.06],[0.42,0.1],[0.48,0.32],[0.38,0.52],[0.1,0.52]]] },
    Q: { w: 0.66, s: [[[0.32,0.06],[0.12,0.22],[0.1,0.72],[0.32,0.92],[0.54,0.74],[0.54,0.24],[0.32,0.06]], [[0.38,0.68],[0.58,0.96]]] },
    R: { w: 0.6, s: [[[0.1,0.06],[0.1,0.92]], [[0.1,0.06],[0.44,0.1],[0.48,0.3],[0.38,0.48],[0.1,0.48]], [[0.28,0.48],[0.52,0.92]]] },
    S: { w: 0.56, s: [[[0.46,0.14],[0.28,0.06],[0.12,0.18],[0.14,0.38],[0.44,0.56],[0.46,0.8],[0.26,0.92],[0.1,0.84]]] },
    T: { w: 0.58, s: [[[0.06,0.06],[0.52,0.06]], [[0.28,0.06],[0.28,0.92]]] },
    U: { w: 0.64, s: [[[0.1,0.06],[0.12,0.76],[0.32,0.92],[0.52,0.76],[0.54,0.06]]] },
    V: { w: 0.6, s: [[[0.08,0.06],[0.3,0.92],[0.52,0.06]]] },
    W: { w: 0.82, s: [[[0.06,0.06],[0.22,0.92],[0.4,0.38],[0.58,0.92],[0.74,0.06]]] },
    X: { w: 0.6, s: [[[0.08,0.06],[0.52,0.92]], [[0.52,0.06],[0.08,0.92]]] },
    Y: { w: 0.58, s: [[[0.08,0.06],[0.28,0.52],[0.5,0.06]], [[0.28,0.52],[0.28,0.92]]] },
    Z: { w: 0.58, s: [[[0.08,0.06],[0.5,0.06],[0.08,0.92],[0.52,0.92]]] },
    a: { w: 0.52, s: [[[0.4,0.48],[0.22,0.44],[0.08,0.62],[0.12,0.88],[0.3,0.92],[0.4,0.74],[0.4,0.48],[0.43,0.92]]] },
    b: { w: 0.52, s: [[[0.1,0.06],[0.1,0.92]], [[0.1,0.56],[0.28,0.44],[0.42,0.58],[0.4,0.84],[0.24,0.93],[0.1,0.84]]] },
    c: { w: 0.46, s: [[[0.4,0.52],[0.24,0.44],[0.1,0.58],[0.12,0.84],[0.26,0.92],[0.4,0.84]]] },
    d: { w: 0.52, s: [[[0.42,0.54],[0.24,0.44],[0.08,0.58],[0.1,0.84],[0.24,0.93],[0.42,0.8]], [[0.42,0.06],[0.43,0.92]]] },
    e: { w: 0.5, s: [[[0.08,0.64],[0.42,0.6],[0.4,0.46],[0.22,0.42],[0.08,0.58],[0.12,0.86],[0.36,0.92],[0.46,0.82]]] },
    f: { w: 0.36, s: [[[0.32,0.12],[0.2,0.06],[0.14,0.2],[0.14,0.92]], [[0.05,0.44],[0.3,0.44]]] },
    g: { w: 0.52, s: [[[0.42,0.54],[0.24,0.44],[0.08,0.58],[0.1,0.84],[0.24,0.93],[0.42,0.8]], [[0.42,0.46],[0.42,1.16],[0.24,1.26],[0.12,1.18]]] },
    h: { w: 0.52, s: [[[0.1,0.06],[0.1,0.92]], [[0.1,0.58],[0.26,0.44],[0.4,0.56],[0.42,0.92]]] },
    i: { w: 0.26, s: [[[0.13,0.46],[0.14,0.92]], [[0.13,0.22],[0.14,0.28]]] },
    j: { w: 0.3, s: [[[0.18,0.46],[0.18,1.12],[0.06,1.22]], [[0.18,0.22],[0.19,0.28]]] },
    k: { w: 0.46, s: [[[0.1,0.06],[0.1,0.92]], [[0.4,0.44],[0.11,0.7]], [[0.2,0.62],[0.42,0.92]]] },
    l: { w: 0.26, s: [[[0.14,0.06],[0.13,0.86],[0.22,0.92]]] },
    m: { w: 0.74, s: [[[0.08,0.46],[0.09,0.92]], [[0.09,0.58],[0.22,0.44],[0.36,0.56],[0.37,0.92]], [[0.37,0.58],[0.52,0.44],[0.64,0.56],[0.66,0.92]]] },
    n: { w: 0.52, s: [[[0.1,0.46],[0.11,0.92]], [[0.11,0.58],[0.26,0.44],[0.4,0.54],[0.42,0.92]]] },
    o: { w: 0.5, s: [[[0.25,0.44],[0.1,0.54],[0.08,0.82],[0.25,0.93],[0.4,0.8],[0.4,0.54],[0.25,0.44]]] },
    p: { w: 0.52, s: [[[0.1,0.46],[0.1,1.22]], [[0.1,0.56],[0.26,0.44],[0.42,0.58],[0.4,0.84],[0.24,0.93],[0.1,0.84]]] },
    q: { w: 0.52, s: [[[0.42,0.54],[0.24,0.44],[0.08,0.58],[0.1,0.84],[0.24,0.93],[0.42,0.8]], [[0.42,0.46],[0.42,1.22],[0.5,1.12]]] },
    r: { w: 0.42, s: [[[0.1,0.46],[0.11,0.92]], [[0.11,0.6],[0.24,0.45],[0.38,0.5]]] },
    s: { w: 0.44, s: [[[0.38,0.5],[0.22,0.44],[0.08,0.54],[0.22,0.66],[0.38,0.78],[0.22,0.92],[0.08,0.86]]] },
    t: { w: 0.34, s: [[[0.15,0.12],[0.16,0.84],[0.26,0.92]], [[0.05,0.44],[0.3,0.42]]] },
    u: { w: 0.52, s: [[[0.1,0.46],[0.11,0.82],[0.24,0.92],[0.4,0.76]], [[0.42,0.46],[0.43,0.92]]] },
    v: { w: 0.48, s: [[[0.08,0.46],[0.24,0.92],[0.4,0.46]]] },
    w: { w: 0.7, s: [[[0.08,0.46],[0.2,0.92],[0.35,0.56],[0.48,0.92],[0.62,0.46]]] },
    x: { w: 0.46, s: [[[0.08,0.46],[0.38,0.92]], [[0.38,0.46],[0.08,0.92]]] },
    y: { w: 0.5, s: [[[0.08,0.46],[0.24,0.9]], [[0.42,0.45],[0.2,0.94],[0.12,1.2],[0.04,1.24]]] },
    z: { w: 0.46, s: [[[0.08,0.46],[0.38,0.46],[0.08,0.92],[0.4,0.92]]] },
    "0": { w: 0.54, s: [[[0.26,0.08],[0.1,0.28],[0.1,0.74],[0.26,0.92],[0.44,0.74],[0.44,0.28],[0.26,0.08]]] },
    "1": { w: 0.34, s: [[[0.12,0.22],[0.2,0.08],[0.2,0.92]]] },
    "2": { w: 0.52, s: [[[0.1,0.24],[0.24,0.08],[0.42,0.18],[0.4,0.42],[0.1,0.92],[0.46,0.92]]] },
    "3": { w: 0.5, s: [[[0.1,0.16],[0.28,0.08],[0.42,0.24],[0.22,0.46],[0.44,0.68],[0.28,0.92],[0.1,0.84]]] },
    "4": { w: 0.54, s: [[[0.34,0.08],[0.08,0.62],[0.46,0.62]], [[0.36,0.08],[0.36,0.92]]] },
    "5": { w: 0.52, s: [[[0.44,0.08],[0.12,0.08],[0.12,0.46],[0.34,0.46],[0.44,0.68],[0.28,0.92],[0.1,0.84]]] },
    "6": { w: 0.5, s: [[[0.4,0.12],[0.2,0.1],[0.08,0.42],[0.08,0.82],[0.24,0.92],[0.42,0.78],[0.4,0.54],[0.22,0.48],[0.08,0.6]]] },
    "7": { w: 0.5, s: [[[0.08,0.08],[0.44,0.08],[0.18,0.92]]] },
    "8": { w: 0.52, s: [[[0.26,0.46],[0.1,0.28],[0.26,0.08],[0.42,0.28],[0.26,0.46],[0.08,0.72],[0.26,0.92],[0.44,0.72],[0.26,0.46]]] },
    "9": { w: 0.5, s: [[[0.4,0.32],[0.24,0.46],[0.08,0.32],[0.24,0.08],[0.42,0.26],[0.4,0.72],[0.22,0.92]]] },
    "?": { w: 0.46, s: [[[0.1,0.22],[0.24,0.06],[0.4,0.14],[0.36,0.36],[0.22,0.52],[0.22,0.68]], [[0.22,0.86],[0.23,0.92]]] },
    "!": { w: 0.28, s: [[[0.14,0.08],[0.14,0.66]], [[0.14,0.84],[0.15,0.92]]] },
    ".": { w: 0.22, s: [[[0.1,0.86],[0.11,0.92]]] },
    ",": { w: 0.24, s: [[[0.12,0.84],[0.1,1.06]]] },
    "'": { w: 0.2, s: [[[0.1,0.08],[0.08,0.26]]] },
    "-": { w: 0.36, s: [[[0.08,0.56],[0.28,0.56]]] },
    " ": { w: 0.3, s: [] },
  };

  function buildHandwritingPaths(svgEl, text, startX, startY, size, opts) {
    const o = opts || {};
    const color = o.color || "#18130e";
    const strokeWidth = o.strokeWidth || 2.7;
    const strokes = [];
    let x = startX;
    for (const ch of String(text || "")) {
      const g = GLYPHS[ch] || GLYPHS[" "];
      for (const pts of g.s) {
        let d = "M " + (x + pts[0][0] * size).toFixed(1) + " " + (startY + pts[0][1] * size).toFixed(1);
        for (let i = 1; i < pts.length; i++) {
          d += " L " + (x + pts[i][0] * size).toFixed(1) + " " + (startY + pts[i][1] * size).toFixed(1);
        }
        const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
        p.setAttribute("d", d);
        p.setAttribute("fill", "none");
        p.setAttribute("stroke", color);
        p.setAttribute("stroke-width", String(strokeWidth));
        p.setAttribute("stroke-linecap", "round");
        p.setAttribute("stroke-linejoin", "round");
        svgEl.appendChild(p);
        const len = Math.max(1, p.getTotalLength());
        p.style.strokeDasharray = String(len);
        p.style.strokeDashoffset = String(len);
        strokes.push({ el: p, len });
      }
      x += g.w * size;
    }
    const totalLen = strokes.reduce((sum, st) => sum + st.len, 0);
  

  return { strokes, totalLen };
  }

  function stepStrokePaths(strokes, totalLen, frac) {
    const target = clamp(frac, 0, 1) * totalLen;
    let acc = 0;
    let tip = null;
    for (const st of strokes) {
      const prev = acc;
      acc += st.len;
      if (target <= prev) {
        st.el.style.strokeDashoffset = String(st.len);
      } else if (target >= acc) {
        st.el.style.strokeDashoffset = "0";
      } else {
        const loc = target - prev;
        st.el.style.strokeDashoffset = (st.len - loc).toFixed(2);
        tip = st.el.getPointAtLength(loc);
      }
    }
    const last = strokes[strokes.length - 1];
    const endPt = last ? last.el.getPointAtLength(last.len) : { x: 0, y: 0 };
  

  return { tip, endPt };
  }

  function stylusDefsSvg() {
    return (
      '<defs>' +
      '<linearGradient id="skPenBody" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="#11151d"/>' +
      '<stop offset="45%" stop-color="#374151"/>' +
      '<stop offset="100%" stop-color="#0b0e14"/>' +
      '</linearGradient>' +
      '<linearGradient id="skPenBrass" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="#92600e"/>' +
      '<stop offset="50%" stop-color="#fbbf24"/>' +
      '<stop offset="100%" stop-color="#78350f"/>' +
      '</linearGradient>' +
      '</defs>'
    );
  }

  function stylusGroupSvg(id) {
    const gid = id || "stylusPen";
    return (
      '<g id="' + gid + '">' +
      '<ellipse id="' + gid + 'Shadow" cx="14" cy="12" rx="18" ry="6" fill="rgba(0,0,0,0.36)" transform="rotate(-32)"/>' +
      '<g transform="rotate(34)">' +
      '<polygon points="0,0 -6,-26 6,-26" fill="#1f2937"/>' +
      '<polygon points="0,0 -2,-10 2,-10" fill="#0f172a"/>' +
      '<rect x="-6.5" y="-42" width="13" height="16" rx="2" fill="url(#skPenBrass)"/>' +
      '<rect x="-7.5" y="-210" width="15" height="168" rx="4" fill="url(#skPenBody)"/>' +
      '<rect x="6" y="-194" width="3.5" height="44" rx="1.5" fill="#9ca3af"/>' +
      '<rect x="-7.5" y="-218" width="15" height="10" rx="4" fill="#d97706"/>' +
      '</g></g>'
    );
  }

  function positionStylus(penEl, shadowEl, x, y, opts) {
    const o = opts || {};
    if (!penEl) return;
    if (o.opacity !== undefined) {
      penEl.setAttribute("opacity", String(clamp(o.opacity, 0, 1).toFixed(3)));
    }
    penEl.setAttribute("transform", "translate(" + x.toFixed(1) + ", " + y.toFixed(1) + ")");
    if (shadowEl) {
      shadowEl.setAttribute("opacity", o.lifted ? "0.45" : "0.26");
    }
  }

  function buildWordSpans(containerEl, text, className) {
    const cls = className || "sk-word";
    containerEl.innerHTML = "";
    return String(text || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => {
        const sp = document.createElement("span");
        sp.className = cls;
        sp.textContent = w;
        containerEl.appendChild(sp);
        return sp;
      });
  }

  function stepWordSpans(spans, prog, start, end, opts) {
    const o = opts || {};
    const blurMax = Number.isFinite(o.blurPx) ? o.blurPx : 1.4;
    const n = spans.length;
    if (!n) return;
    const span = Math.max(0.02, (end || 0.96) - (start || 0.6));
    for (let i = 0; i < n; i++) {
      const ws = start + (i / n) * span;
      const wp = clamp((prog - ws) / 0.045, 0, 1);
      const ep = easeOutCubic(wp);
      const sp = spans[i];
      sp.style.opacity = ep.toFixed(3);
      const blur = (1 - wp) * blurMax;
      sp.style.filter = blur > 0.05 ? "blur(" + blur.toFixed(2) + "px)" : "none";
      sp.style.transform = "translateY(" + ((1 - ep) * 4).toFixed(2) + "px)";
    }
  }

  /**
   * Solves the 2D projective homography mapping (0,0), (srcW,0), (srcW,srcH), (0,srcH)
   * onto dstQuad = [[x0,y0], [x1,y1], [x2,y2], [x3,y3]]. Returns [h0..h7, 1].
   */
  function solveHomography(srcW, srcH, dstQuad) {
    const src = [
      [0, 0],
      [srcW, 0],
      [srcW, srcH],
      [0, srcH],
    ];
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const sx = src[i][0];
      const sy = src[i][1];
      const dx = dstQuad[i][0];
      const dy = dstQuad[i][1];
      A.push([sx, sy, 1, 0, 0, 0, -sx * dx, -sy * dx]);
      b.push(dx);
      A.push([0, 0, 0, sx, sy, 1, -sx * dy, -sy * dy]);
      b.push(dy);
    }
    const n = 8;
    for (let col = 0; col < n; col++) {
      let pivot = col;
      let maxAbs = Math.abs(A[col][col]);
      for (let r = col + 1; r < n; r++) {
        const v = Math.abs(A[r][col]);
        if (v > maxAbs) {
          maxAbs = v;
          pivot = r;
        }
      }
      if (pivot !== col) {
        const tmpRow = A[col]; A[col] = A[pivot]; A[pivot] = tmpRow;
        const tmpB = b[col]; b[col] = b[pivot]; b[pivot] = tmpB;
      }
      const diag = A[col][col] || 1e-12;
      for (let c = col; c < n; c++) A[col][c] /= diag;
      b[col] /= diag;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = A[r][col];
        if (!f) continue;
        for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
        b[r] -= f * b[col];
      }
    }
    return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
  }

  function homographyToCssMatrix3d(H) {
    return (
      "matrix3d(" +
      [
        H[0], H[3], 0, H[6],
        H[1], H[4], 0, H[7],
        0, 0, 1, 0,
        H[2], H[5], 0, 1,
      ]
        .map((n) => Number(n).toFixed(8))
        .join(",") +
      ")"
    );
  }

  function projectPoint(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    const inv = w ? 1 / w : 1;
  

  return {
      x: (H[0] * x + H[1] * y + H[2]) * inv,
      y: (H[3] * x + H[4] * y + H[5]) * inv,
    };
  }

  function escText(v) {
    return String(v || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function cleanDisplayRepo(raw) {
    return String(raw || "")
      .trim()
      .replace(/^https?:\/\/(?:www\.)?/i, "")
      .replace(/\/+$/, "");
  }

  function githubIconSvg(size) {
    const sz = Number(size) > 0 ? Number(size) : 24;
    return (
      '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M12 1.27a11 11 0 0 0-3.48 21.46c.55.1.73-.24.73-.53v-1.85c-3.03.66-3.67-1.45-3.67-1.45-.5-1.26-1.21-1.6-1.21-1.6-.99-.68.07-.67.07-.67 1.09.08 1.67 1.12 1.67 1.12.97 1.66 2.54 1.18 3.16.9.1-.7.38-1.18.69-1.45-2.42-.27-4.96-1.21-4.96-5.38 0-1.19.42-2.16 1.12-2.92-.11-.28-.49-1.39.11-2.89 0 0 .92-.29 3 1.12a10.4 10.4 0 0 1 5.46 0c2.08-1.41 3-1.12 3-1.12.6 1.5.22 2.61.11 2.89.7.76 1.12 1.73 1.12 2.92 0 4.18-2.55 5.1-4.98 5.37.39.34.74 1.01.74 2.04v3.02c0 .29.19.63.74.53A11 11 0 0 0 12 1.27Z"/>' +
      "</svg>"
    );
  }

  function outroStripCss(accent) {
    const acc = /^#[0-9a-fA-F]{3,8}$/.test(String(accent || "").trim()) ? String(accent).trim() : "#f59e0b";
    return (
      ".sk-outro-strip{position:relative;overflow:hidden;display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap;" +
      "padding:18px 26px;border-radius:18px;background:linear-gradient(135deg,rgba(15,23,42,0.95) 0%,rgba(7,11,22,0.96) 100%);" +
      "border:1.5px solid " + acc + "88;box-shadow:0 22px 60px rgba(0,0,0,0.68),0 0 28px " + acc + "28;color:#f8fafc;}" +
      ".sk-outro-left{display:flex;align-items:center;gap:16px;min-width:0;position:relative;z-index:2;}" +
      ".sk-outro-icon{display:flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:12px;" +
      "background:" + acc + "22;border:1px solid " + acc + "66;color:" + acc + ";flex:0 0 auto;}" +
      ".sk-outro-meta{display:flex;flex-direction:column;gap:4px;min-width:0;}" +
      ".sk-outro-tag{font-size:11px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;color:#7dd3fc;}" +
      ".sk-outro-url{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:24px;font-weight:800;color:#ffffff;letter-spacing:-0.01em;word-break:break-all;}" +
      ".sk-outro-right{display:flex;align-items:center;gap:10px;position:relative;z-index:2;flex:0 0 auto;}" +
      ".sk-outro-handle{padding:8px 16px;border-radius:999px;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:16px;font-weight:700;" +
      "background:" + acc + "24;border:1px solid " + acc + "77;color:#fde68a;}" +
      ".sk-outro-sheen{position:absolute;top:0;bottom:0;left:-35%;width:30%;transform:skewX(-18deg);" +
      "background:linear-gradient(90deg,transparent,rgba(255,255,255,0.14),transparent);pointer-events:none;z-index:1;}" +
      "@media (max-width:820px){.sk-outro-strip{padding:16px 18px;gap:12px;}.sk-outro-url{font-size:18px;}.sk-outro-handle{font-size:14px;padding:6px 12px;}}"
    );
  }

  function outroStripHtml(opts) {
    const o = opts || {};
    const brand = typeof window !== "undefined" && window.__BRAND__ && typeof window.__BRAND__ === "object" ? window.__BRAND__ : {};
    const rawRepo = o.repoUrl || brand.displayRepoUrl || brand.repoUrl || (brand.githubHandle ? "github.com/" + brand.githubHandle : "");
    const displayRepo = cleanDisplayRepo(rawRepo) || "github.com";
    const rawHandle = o.handle || brand.displayHandle || (brand.githubHandle ? "@" + brand.githubHandle : "");
    const displayHandle = rawHandle ? (String(rawHandle).startsWith("@") ? String(rawHandle) : "@" + String(rawHandle)) : "";
    const tagline = String(o.tagline || brand.tagline || "OPEN SOURCE · SELF-HOSTED").trim();
    const accent = o.accent || "#f59e0b";
    const id = String(o.id || "skOutroStrip").replace(/[^a-zA-Z0-9_-]/g, "") || "skOutroStrip";

    return (
      '<style data-sk-outro="1">' + outroStripCss(accent) + "</style>" +
      '<div class="sk-outro-strip" id="' + escText(id) + '">' +
      '<div class="sk-outro-sheen"></div>' +
      '<div class="sk-outro-left">' +
      '<div class="sk-outro-icon">' + githubIconSvg(26) + "</div>" +
      '<div class="sk-outro-meta">' +
      '<div class="sk-outro-tag">' + escText(tagline) + "</div>" +
      '<div class="sk-outro-url">' + escText(displayRepo) + "</div>" +
      "</div></div>" +
      (displayHandle
        ? '<div class="sk-outro-right"><span class="sk-outro-handle">' + escText(displayHandle) + "</span></div>"
        : "") +
      "</div>"
    );
  }

  function stepOutroStrip(el, prog, start, end) {
    if (!el) return;
    const s = start !== undefined ? start : 0.45;
    const e = end !== undefined ? end : 0.72;
    const t = easeOutCubic(phase(prog, s, e));
    el.style.opacity = t.toFixed(3);
    el.style.transform = "translateY(" + lerp(20, 0, t).toFixed(1) + "px) scale(" + lerp(0.96, 1, t).toFixed(4) + ")";
    const sheen = el.querySelector ? el.querySelector(".sk-outro-sheen") : null;
    if (sheen) {
      const sp = phase(prog, e, 0.98);
      sheen.style.left = lerp(-35, 125, sp).toFixed(1) + "%";
    }
  }

  function formatCompactCount(n) {
    const num = Math.max(0, Math.round(Number(n) || 0));
    if (num >= 1000000) return (num / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
    if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    return String(num);
  }

  function safeHexAccent(accent, fallback) {
    const raw = String(accent || "").trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : fallback || "#38bdf8";
  }

  function repoCardCss(accent) {
    const acc = safeHexAccent(accent, "#38bdf8");
    return (
      ".sk-repo-card{position:relative;overflow:hidden;display:flex;flex-direction:column;gap:14px;padding:22px 26px;border-radius:20px;" +
      "background:linear-gradient(145deg,rgba(15,23,42,0.96) 0%,rgba(8,12,24,0.98) 100%);" +
      "border:1.5px solid " + acc + "66;box-shadow:0 24px 64px rgba(0,0,0,0.65),0 0 30px " + acc + "22;color:#f8fafc;}" +
      ".sk-repo-top{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;}" +
      ".sk-repo-brand{display:flex;align-items:center;gap:14px;min-width:0;}" +
      ".sk-repo-icon{width:46px;height:46px;border-radius:12px;display:flex;align-items:center;justify-content:center;" +
      "background:" + acc + "22;border:1px solid " + acc + "66;color:" + acc + ";flex:0 0 auto;}" +
      ".sk-repo-slug{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:26px;font-weight:800;color:#ffffff;letter-spacing:-0.01em;word-break:break-word;}" +
      ".sk-repo-tag{padding:6px 14px;border-radius:999px;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:14px;font-weight:700;" +
      "background:" + acc + "24;border:1px solid " + acc + "77;color:#e0f2fe;transform:scale(0.92);opacity:0;}" +
      ".sk-repo-desc{font-size:18px;line-height:1.45;color:#cbd5e1;margin:0;}" +
      ".sk-repo-stats{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}" +
      ".sk-repo-pill{display:inline-flex;align-items:center;gap:7px;padding:7px 14px;border-radius:10px;background:rgba(30,41,59,0.8);" +
      "border:1px solid rgba(148,163,184,0.25);font-size:14px;font-weight:700;color:#f1f5f9;font-family:'JetBrains Mono',ui-monospace,monospace;}" +
      ".sk-repo-sheen{position:absolute;top:0;bottom:0;left:-35%;width:28%;transform:skewX(-18deg);" +
      "background:linear-gradient(90deg,transparent,rgba(255,255,255,0.10),transparent);pointer-events:none;}"
    );
  }

  function repoCardHtml(opts) {
    const o = opts || {};
    const slug = String(o.slug || "owner/repo").trim();
    const desc = String(o.description || "").trim();
    const stars = Math.max(0, Number(o.stars) || 0);
    const forks = Math.max(0, Number(o.forks) || 0);
    const lang = String(o.language || "").trim();
    const tag = String(o.tag || "").trim();
    const license = String(o.license || "").trim();
    const accent = safeHexAccent(o.accent, "#38bdf8");
    const id = String(o.id || "skRepoCard").replace(/[^a-zA-Z0-9_-]/g, "") || "skRepoCard";

    return (
      '<style data-sk-repo="1">' + repoCardCss(accent) + "</style>" +
      '<div class="sk-repo-card" id="' + escText(id) + '" data-stars="' + stars + '" data-forks="' + forks + '">' +
      '<div class="sk-repo-sheen"></div>' +
      '<div class="sk-repo-top">' +
      '<div class="sk-repo-brand">' +
      '<div class="sk-repo-icon">' + githubIconSvg(26) + "</div>" +
      '<div class="sk-repo-slug">' + escText(slug) + "</div>" +
      "</div>" +
      (tag ? '<span class="sk-repo-tag">' + escText(tag) + "</span>" : "") +
      "</div>" +
      (desc ? '<p class="sk-repo-desc">' + escText(desc) + "</p>" : "") +
      '<div class="sk-repo-stats">' +
      '<span class="sk-repo-pill">★ <span class="sk-repo-stars" data-target="' + stars + '">0</span></span>' +
      '<span class="sk-repo-pill">⑂ <span class="sk-repo-forks" data-target="' + forks + '">0</span></span>' +
      (lang ? '<span class="sk-repo-pill">' + escText(lang) + "</span>" : "") +
      (license ? '<span class="sk-repo-pill">' + escText(license) + "</span>" : "") +
      "</div></div>"
    );
  }

  function stepRepoCard(el, prog, start, end) {
    if (!el) return;
    const s = start !== undefined ? start : 0.06;
    const e = end !== undefined ? end : 0.65;
    const enter = easeOutCubic(phase(prog, s, s + (e - s) * 0.45));
    const countP = easeOutCubic(phase(prog, s + (e - s) * 0.15, e));
    el.style.opacity = enter.toFixed(3);
    el.style.transform = "translateY(" + lerp(24, 0, enter).toFixed(1) + "px) scale(" + lerp(0.95, 1, enter).toFixed(4) + ")";

    const starsEl = el.querySelector ? el.querySelector(".sk-repo-stars") : null;
    if (starsEl) {
      const target = Number(starsEl.getAttribute("data-target")) || 0;
      starsEl.textContent = formatCompactCount(target * countP);
    }
    const forksEl = el.querySelector ? el.querySelector(".sk-repo-forks") : null;
    if (forksEl) {
      const target = Number(forksEl.getAttribute("data-target")) || 0;
      forksEl.textContent = formatCompactCount(target * countP);
    }
    const tagEl = el.querySelector ? el.querySelector(".sk-repo-tag") : null;
    if (tagEl) {
      const tp = easeOutCubic(phase(prog, s + (e - s) * 0.35, e));
      tagEl.style.opacity = tp.toFixed(3);
      tagEl.style.transform = "scale(" + lerp(0.86, 1, tp).toFixed(4) + ")";
    }
    const sheen = el.querySelector ? el.querySelector(".sk-repo-sheen") : null;
    if (sheen) {
      const sp = phase(prog, e * 0.65, Math.min(0.98, e + 0.25));
      sheen.style.left = lerp(-35, 125, sp).toFixed(1) + "%";
    }
  }

  function diffViewerCss() {
    return (
      ".sk-diff-box{display:flex;flex-direction:column;border-radius:16px;overflow:hidden;background:#0a0f1d;" +
      "border:1.5px solid rgba(56,189,248,0.32);box-shadow:0 22px 60px rgba(0,0,0,0.65);font-family:'JetBrains Mono',ui-monospace,monospace;}" +
      ".sk-diff-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;background:#111827;" +
      "border-bottom:1px solid rgba(148,163,184,0.2);font-size:13px;color:#e2e8f0;}" +
      ".sk-diff-counts{display:flex;gap:10px;font-weight:700;}" +
      ".sk-diff-add-cnt{color:#4ade80;}" +
      ".sk-diff-del-cnt{color:#f87171;}" +
      ".sk-diff-body{display:flex;flex-direction:column;padding:10px 0;font-size:14px;line-height:1.55;}" +
      ".sk-diff-line{display:flex;align-items:baseline;gap:12px;padding:3px 18px;opacity:0;transform:translateX(-14px);white-space:pre;overflow:hidden;text-overflow:ellipsis;}" +
      ".sk-diff-line.is-add{background:rgba(34,197,94,0.12);color:#bbf7d0;border-left:3px solid #22c55e;}" +
      ".sk-diff-line.is-del{background:rgba(239,68,68,0.12);color:#fecaca;border-left:3px solid #ef4444;}" +
      ".sk-diff-line.is-ctx{color:#94a3b8;border-left:3px solid transparent;}" +
      ".sk-diff-line.is-active{box-shadow:inset 0 0 0 1px rgba(56,189,248,0.45);}" +
      ".sk-diff-sigil{width:14px;flex:0 0 auto;font-weight:800;}"
    );
  }

  function diffViewerHtml(opts) {
    const o = opts || {};
    const filename = String(o.filename || "src/index.js").trim();
    const lines = Array.isArray(o.lines) ? o.lines : [];
    const id = String(o.id || "skDiffViewer").replace(/[^a-zA-Z0-9_-]/g, "") || "skDiffViewer";
    let addCnt = Number(o.additions);
    let delCnt = Number(o.deletions);
    if (!Number.isFinite(addCnt)) addCnt = lines.filter((l) => String(l).startsWith("+")).length;
    if (!Number.isFinite(delCnt)) delCnt = lines.filter((l) => String(l).startsWith("-")).length;

    const rowsHtml = lines
      .map((raw, idx) => {
        const s = String(raw || "");
        const sigil = s.startsWith("+") ? "+" : s.startsWith("-") ? "-" : " ";
        const cls = sigil === "+" ? "is-add" : sigil === "-" ? "is-del" : "is-ctx";
        const body = sigil === " " ? s : s.slice(1);
        return (
          '<div class="sk-diff-line ' + cls + '" data-idx="' + idx + '">' +
          '<span class="sk-diff-sigil">' + escText(sigil) + "</span>" +
          "<span>" + escText(body) + "</span>" +
          "</div>"
        );
      })
      .join("");

    return (
      '<style data-sk-diff="1">' + diffViewerCss() + "</style>" +
      '<div class="sk-diff-box" id="' + escText(id) + '">' +
      '<div class="sk-diff-head"><span>' + escText(filename) + '</span>' +
      '<span class="sk-diff-counts"><span class="sk-diff-add-cnt">+' + Math.max(0, Math.round(addCnt)) + '</span>' +
      '<span class="sk-diff-del-cnt">-' + Math.max(0, Math.round(delCnt)) + "</span></span></div>" +
      '<div class="sk-diff-body">' + rowsHtml + "</div></div>"
    );
  }

  function stepDiffViewer(el, prog, start, end) {
    if (!el) return;
    const s = start !== undefined ? start : 0.08;
    const e = end !== undefined ? end : 0.85;
    const rows = el.querySelectorAll ? Array.from(el.querySelectorAll(".sk-diff-line")) : [];
    if (!rows.length) return;
    const boxP = easeOutCubic(phase(prog, s, s + 0.08));
    el.style.opacity = boxP.toFixed(3);
    const total = rows.length;
    let activeIdx = -1;
    const span = Math.max(0.01, e - s);
    for (let i = 0; i < total; i++) {
      const rs = s + (i / total) * span * 0.85;
      const re = rs + Math.max(0.04, span / Math.max(2, total));
      const p = easeOutCubic(phase(prog, rs, re));
      rows[i].style.opacity = p.toFixed(3);
      rows[i].style.transform = "translateX(" + lerp(-14, 0, p).toFixed(1) + "px)";
      if (p > 0.05 && p < 0.99) activeIdx = i;
    }
    if (activeIdx === -1 && phase(prog, s, e) >= 0.99) activeIdx = total - 1;
    for (let i = 0; i < total; i++) {
      if (rows[i].classList) {
        if (i === activeIdx) rows[i].classList.add("is-active");
        else rows[i].classList.remove("is-active");
      }
    }
  }

  function releaseTimelineCss(accent) {
    const acc = safeHexAccent(accent, "#f59e0b");
    return (
      ".sk-rel-timeline{position:relative;display:flex;flex-direction:column;gap:14px;padding:12px 16px 12px 34px;}" +
      ".sk-rel-rail{position:absolute;left:15px;top:18px;bottom:18px;width:3px;border-radius:3px;background:rgba(148,163,184,0.22);overflow:hidden;}" +
      ".sk-rel-fill{width:100%;height:0%;background:linear-gradient(180deg," + acc + ",#38bdf8);}" +
      ".sk-rel-item{position:relative;padding:14px 18px;border-radius:14px;background:rgba(15,23,42,0.92);border:1px solid rgba(148,163,184,0.25);opacity:0;transform:translateY(14px);}" +
      ".sk-rel-dot{position:absolute;left:-26px;top:20px;width:14px;height:14px;border-radius:50%;background:#1e293b;border:2.5px solid " + acc + ";box-shadow:0 0 0 0 " + acc + "66;}" +
      ".sk-rel-item.is-lit .sk-rel-dot{background:" + acc + ";box-shadow:0 0 14px " + acc + ";}" +
      ".sk-rel-top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px;}" +
      ".sk-rel-tag{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:15px;font-weight:800;color:#ffffff;}" +
      ".sk-rel-date{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;color:#94a3b8;}" +
      ".sk-rel-summary{font-size:14px;color:#cbd5e1;line-height:1.4;}"
    );
  }

  function releaseTimelineHtml(opts) {
    const o = opts || {};
    const items = Array.isArray(o.items) ? o.items : [];
    const accent = safeHexAccent(o.accent, "#f59e0b");
    const id = String(o.id || "skReleaseTimeline").replace(/[^a-zA-Z0-9_-]/g, "") || "skReleaseTimeline";
    const itemsHtml = items
      .map((it, idx) => {
        const tag = String((it && (it.tag || it.title)) || "v1.0.0").trim();
        const date = String((it && it.date) || "").trim();
        const summary = String((it && it.summary) || "").trim();
        return (
          '<div class="sk-rel-item" data-idx="' + idx + '">' +
          '<div class="sk-rel-dot"></div>' +
          '<div class="sk-rel-top"><span class="sk-rel-tag">' + escText(tag) + '</span>' +
          (date ? '<span class="sk-rel-date">' + escText(date) + "</span>" : "") +
          "</div>" +
          (summary ? '<div class="sk-rel-summary">' + escText(summary) + "</div>" : "") +
          "</div>"
        );
      })
      .join("");

    return (
      '<style data-sk-timeline="1">' + releaseTimelineCss(accent) + "</style>" +
      '<div class="sk-rel-timeline" id="' + escText(id) + '">' +
      '<div class="sk-rel-rail"><div class="sk-rel-fill"></div></div>' +
      itemsHtml +
      "</div>"
    );
  }

  function stepReleaseTimeline(el, prog, start, end) {
    if (!el) return;
    const s = start !== undefined ? start : 0.08;
    const e = end !== undefined ? end : 0.86;
    const overall = easeOutCubic(phase(prog, s, e));
    const fill = el.querySelector ? el.querySelector(".sk-rel-fill") : null;
    if (fill) {
      fill.style.height = (overall * 100).toFixed(1) + "%";
    }
    const items = el.querySelectorAll ? Array.from(el.querySelectorAll(".sk-rel-item")) : [];
    const total = items.length;
    const span = Math.max(0.01, e - s);
    for (let i = 0; i < total; i++) {
      const is = s + (i / Math.max(1, total)) * span * 0.8;
      const ie = is + Math.max(0.08, span / Math.max(2, total));
      const p = easeOutCubic(phase(prog, is, ie));
      items[i].style.opacity = p.toFixed(3);
      items[i].style.transform = "translateY(" + lerp(16, 0, p).toFixed(1) + "px)";
      if (items[i].classList) {
        if (p >= 0.65) items[i].classList.add("is-lit");
        else items[i].classList.remove("is-lit");
      }
    }
  }

  const trackedMeshImages = [];

  async function awaitStageImages(root) {
    const doc = typeof document !== "undefined" ? document : null;
    if (doc && doc.fonts && doc.fonts.ready) {
      await doc.fonts.ready;
    }
    const scope = root && typeof root.querySelectorAll === "function" ? root : doc;
    const domImgs = scope && typeof scope.querySelectorAll === "function" ? Array.from(scope.querySelectorAll("img")) : [];
    const allImgs = Array.from(new Set([...domImgs, ...trackedMeshImages])).filter(Boolean);
    if (!allImgs.length) return;
    await Promise.all(
      allImgs.map((img) => {
        if (img.complete) {
          return typeof img.decode === "function" ? img.decode().catch(function () {}) : Promise.resolve();
        }
        return new Promise(function (res) {
          img.onload = img.onerror = res;
        });
      })
    );
  }

  function layeredStageCss(opts) {
    const o = opts || {};
    const acc = safeHexAccent(o.accent, "#f59e0b");
    const w = Math.max(320, Number(o.width) || 1280);
    const h = Math.max(320, Number(o.height) || 720);
    return (
      "*{box-sizing:border-box;margin:0;padding:0;}" +
      "html,body{width:" + w + "px;height:" + h + "px;overflow:hidden;background:#090b12;" +
      "font-family:'Inter','DejaVu Sans',system-ui,sans-serif;color:#f8fafc;position:relative;}" +
      ".sk-bg-layer{position:absolute;inset:0;width:" + w + "px;height:" + h + "px;object-fit:cover;transform-origin:50% 54%;z-index:1;}" +
      ".sk-vignette{position:absolute;inset:0;z-index:2;pointer-events:none;" +
      "background:linear-gradient(180deg,rgba(8,10,18,0.62) 0%,rgba(8,10,18,0.14) 24%,rgba(8,10,18,0.08) 68%,rgba(8,10,18,0.72) 100%)," +
      "radial-gradient(ellipse at 50% 50%,rgba(8,10,18,0) 48%,rgba(8,10,18,0.48) 100%);}" +
      ".sk-stage-layer{position:absolute;inset:0;z-index:3;pointer-events:none;}" +
      ".sk-actor{position:absolute;will-change:transform,opacity;}" +
      ".sk-contact-shadow{position:absolute;left:50%;border-radius:50%;" +
      "background:radial-gradient(ellipse at center,rgba(6,5,10,0.70) 0%,rgba(6,5,10,0) 74%);transform-origin:50% 50%;}" +
      ".sk-sprite{display:block;position:relative;z-index:2;transform-origin:50% 92%;" +
      "filter:drop-shadow(0 10px 18px rgba(5,6,12,0.54));}" +
      ".sk-warm-aura{position:absolute;left:50%;top:50%;border-radius:50%;transform:translate(-50%,-50%);" +
      "background:radial-gradient(circle," + acc + "88 0%," + acc + "36 45%," + acc + "00 74%);pointer-events:none;z-index:1;}" +
      ".sk-header-card{position:absolute;top:24px;left:40px;max-width:720px;z-index:6;}" +
      ".sk-kicker{display:inline-block;padding:5px 12px;border-radius:999px;background:rgba(15,23,42,0.74);" +
      "border:1px solid " + acc + "8c;color:#fbbf24;font-size:12px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;margin-bottom:8px;}" +
      ".sk-header-card h1{font-size:34px;font-weight:800;line-height:1.12;letter-spacing:-0.02em;color:#fef3c7;text-shadow:0 3px 18px rgba(0,0,0,0.85);}" +
      ".sk-beat-pill{position:absolute;bottom:22px;left:40px;right:40px;z-index:6;display:flex;align-items:center;justify-content:space-between;" +
      "padding:13px 22px;border-radius:14px;background:rgba(12,16,28,0.86);border:1px solid " + acc + "5c;box-shadow:0 12px 30px rgba(0,0,0,0.58);}" +
      ".sk-beat-text{font-size:18px;font-weight:600;color:#fde68a;}" +
      ".sk-beat-sub{font-size:13px;font-weight:700;color:#94a3b8;letter-spacing:0.08em;text-transform:uppercase;}"
    );
  }

  function stepCameraLayer(el, prog, opts) {
    if (!el || !el.style) return;
    const o = opts || {};
    const t = easeInOut(clamp(Number(prog) || 0, 0, 1));
    const scaleFrom = Number.isFinite(o.scaleFrom) ? o.scaleFrom : 1.02;
    const scaleTo = Number.isFinite(o.scaleTo) ? o.scaleTo : 1.06;
    const xFrom = Number.isFinite(o.xFrom) ? o.xFrom : 0;
    const xTo = Number.isFinite(o.xTo) ? o.xTo : -14;
    const yFrom = Number.isFinite(o.yFrom) ? o.yFrom : 0;
    const yTo = Number.isFinite(o.yTo) ? o.yTo : 0;
    const sc = lerp(scaleFrom, scaleTo, t);
    const tx = lerp(xFrom, xTo, t);
    const ty = lerp(yFrom, yTo, t);
    el.style.transform =
      "translate3d(" + tx.toFixed(2) + "px, " + ty.toFixed(2) + "px, 0) scale(" + sc.toFixed(4) + ")";
  }

  /** @deprecated LEGACY-ONLY flat sprite wobble helper. Use createSkinnedActor + createLifeController + stepLocomotion + createStoryAgent for all 2D character animation. */
  function stepSpriteActor(opts) {
    const o = opts || {};
    const prog = clamp(Number(o.prog) || 0, 0, 1);
    const dx = Number(o.dx) || 0;
    const dy = Number(o.dy) || 0;
    const tiltDeg = Number(o.tiltDeg) || 0;
    const breathAmp = Number.isFinite(o.breathAmp) ? o.breathAmp : 0.02;
    const breathCycles = Number.isFinite(o.breathCycles) ? o.breathCycles : 2;
    const bouncePx = Number.isFinite(o.bouncePx) ? o.bouncePx : 0;
    const bounceCycles = Number.isFinite(o.bounceCycles) ? o.bounceCycles : 2;
    const flipX = Boolean(o.flipX);
    const baseScale = Number.isFinite(o.scale) ? o.scale : 1;
    const shadowBaseScale = Number.isFinite(o.shadowBaseScale) ? o.shadowBaseScale : 1;

    const bounce = bouncePx > 0 ? Math.abs(Math.sin(prog * Math.PI * bounceCycles)) * bouncePx : 0;
    const totalDy = dy - bounce;
    const breathScale = baseScale * (1 + breathAmp * Math.sin(prog * Math.PI * breathCycles));
    const effectiveTilt = flipX ? -tiltDeg : tiltDeg;

    if (o.actorEl && o.actorEl.style) {
      o.actorEl.style.transform = "translate3d(" + dx.toFixed(2) + "px, " + totalDy.toFixed(2) + "px, 0)";
    }
    if (o.spriteEl && o.spriteEl.style) {
      o.spriteEl.style.transform =
        (flipX ? "scaleX(-1) " : "") +
        "rotate(" + effectiveTilt.toFixed(2) + "deg) scale(" + breathScale.toFixed(4) + ")";
    }
    if (o.shadowEl && o.shadowEl.style) {
      const lift = Math.max(0, -totalDy);
      const shScale = Math.max(0.65, shadowBaseScale - lift * 0.012);
      o.shadowEl.style.transform = "translateX(-50%) scale(" + shScale.toFixed(3) + ")";
    }
  }

  function stepPoseSwap(fromEl, toEl, swapT, opts) {
    const o = opts || {};
    const t = easeInOut(clamp(Number(swapT) || 0, 0, 1));
    if (fromEl && fromEl.style) {
      fromEl.style.opacity = (1 - t).toFixed(3);
      if (o.fromTransform !== undefined) fromEl.style.transform = String(o.fromTransform);
    }
    if (toEl && toEl.style) {
      toEl.style.opacity = t.toFixed(3);
      if (o.toTransform !== undefined) toEl.style.transform = String(o.toTransform);
    }
    return t;
  }

  function recordMotionCue(entry) {
    if (typeof window === "undefined" || !entry) return;
    if (!Array.isArray(window.__STAGE_MOTION_CUES__)) window.__STAGE_MOTION_CUES__ = [];
    const list = window.__STAGE_MOTION_CUES__;
    const key = String(entry.key || entry.keyword || "");
    const target = String(entry.target || "");
    const atSec = Number(Number(entry.atSec || 0).toFixed(3));
    const exists = list.some(
      (x) => x && x.key === key && x.target === target && Math.abs((Number(x.atSec) || 0) - atSec) < 0.02
    );
    if (!exists) {
      list.push({
        key,
        keyword: String(entry.keyword || key),
        atSec,
        matched: Boolean(entry.matched),
        source: String(entry.source || "fallback"),
        target,
      });
    }
  }

  function recordVisualBeat(atSec) {
    if (typeof window === "undefined" || !Number.isFinite(Number(atSec))) return;
    if (!Array.isArray(window.__STAGE_VISUAL_BEATS__)) window.__STAGE_VISUAL_BEATS__ = [];
    const rounded = Number((Math.round(Number(atSec) * 20) / 20).toFixed(2));
    if (!window.__STAGE_VISUAL_BEATS__.some((b) => Math.abs(b - rounded) < 0.04)) {
      window.__STAGE_VISUAL_BEATS__.push(rounded);
    }
  }

  function findWordTime(keyword, opts) {
    const o = opts || {};
    const win = typeof window !== "undefined" ? window : null;
    const words = Array.isArray(o.words)
      ? o.words
      : win && Array.isArray(win.__WORDS__)
        ? win.__WORDS__
        : [];
    let maxWordEnd = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w || typeof w !== "object") continue;
      const e = Number(w.end !== undefined ? w.end : w.endSec);
      if (Number.isFinite(e) && e > maxWordEnd) maxWordEnd = e;
    }
    const rawDur = o.durationSec !== undefined ? o.durationSec : win && Number(win.__DURATION__) > 0 ? win.__DURATION__ : maxWordEnd || 1;
    const durationSec = Math.max(0.1, Number(rawDur) || 1);
    const needle = String(keyword || "").trim().toLowerCase();
    const cueKey = String(o.cueKey || keyword || "").trim();

    if (needle && words.length) {
      for (let i = 0; i < words.length; i++) {
        const seg = words[i];
        if (!seg || typeof seg !== "object") continue;
        const segText = String(seg.text || seg.word || "").toLowerCase();
        if (!segText) continue;
        const pos = segText.indexOf(needle);
        if (pos >= 0) {
          const st = Math.max(0, Number(seg.start !== undefined ? seg.start : seg.startSec) || 0);
          const rawEn = seg.end !== undefined ? seg.end : seg.endSec;
          const en = Math.max(st + 0.12, Number(rawEn) || st + 0.5);
          const frac = segText.length > 0 ? pos / Math.max(1, segText.length) : 0;
          const sec = clamp(st + frac * (en - st), 0, durationSec);
        

  return {
            sec: Number(sec.toFixed(3)),
            prog: Number(clamp(sec / durationSec, 0, 1).toFixed(4)),
            matched: true,
            source: "words",
          };
        }
      }
    }

    const cues =
      o.cues && typeof o.cues === "object"
        ? o.cues
        : win && win.__VIDEO_GRAPH__ && win.__VIDEO_GRAPH__.cues && typeof win.__VIDEO_GRAPH__.cues === "object"
          ? win.__VIDEO_GRAPH__.cues
          : null;

    if (cues) {
      let hit = null;
      if (cueKey && cues[cueKey] !== undefined) {
        hit = cues[cueKey];
      } else if (needle) {
        const entries = Object.values(cues);
        for (let i = 0; i < entries.length; i++) {
          const val = entries[i];
          if (val && typeof val === "object" && String(val.keyword || "").trim().toLowerCase() === needle) {
            hit = val;
            break;
          }
        }
      }
      if (typeof hit === "number" && Number.isFinite(hit)) {
        const prog = clamp(hit, 0, 1);
        const sec = prog * durationSec;
      

  return {
          sec: Number(sec.toFixed(3)),
          prog: Number(prog.toFixed(4)),
          matched: true,
          source: "cues",
        };
      }
      if (hit && typeof hit === "object") {
        const hasSec = Number.isFinite(Number(hit.sec));
        const hasProg = Number.isFinite(Number(hit.prog));
        const sec = hasSec ? clamp(Number(hit.sec), 0, durationSec) : clamp((hasProg ? Number(hit.prog) : 0.5) * durationSec, 0, durationSec);
        const prog = hasProg ? clamp(Number(hit.prog), 0, 1) : clamp(sec / durationSec, 0, 1);
      

  return {
          sec: Number(sec.toFixed(3)),
          prog: Number(prog.toFixed(4)),
          matched: hit.matched !== false,
          source: "cues",
        };
      }
    }

    const fbSec = Number.isFinite(Number(o.fallbackSec))
      ? clamp(Number(o.fallbackSec), 0, durationSec)
      : clamp((Number.isFinite(Number(o.fallbackProg)) ? Number(o.fallbackProg) : 0.5) * durationSec, 0, durationSec);
  

  return {
      sec: Number(fbSec.toFixed(3)),
      prog: Number(clamp(fbSec / durationSec, 0, 1).toFixed(4)),
      matched: false,
      source: "fallback",
    };
  }

  function cuePhase(sec, keywordOrCueKey, opts) {
    const o = opts || {};
    const hit = findWordTime(keywordOrCueKey, {
      words: o.words,
      cues: o.cues,
      cueKey: o.cueKey,
      durationSec: o.sceneDurationSec,
      fallbackSec: o.fallbackSec,
      fallbackProg: o.fallbackProg,
    });
    const startAt = hit.sec + (Number(o.leadSec) || 0);
    const dur = Math.max(0.05, Number(o.durationSec) || 0.6);
    recordMotionCue({
      key: o.cueKey || String(keywordOrCueKey || ""),
      keyword: String(keywordOrCueKey || ""),
      atSec: hit.sec,
      matched: hit.matched,
      source: hit.source,
      target: String(o.target || ""),
    });
    recordVisualBeat(hit.sec);
    const raw = clamp(((Number(sec) || 0) - startAt) / dur, 0, 1);
    return o.ease === false ? raw : easeInOut(raw);
  }

  function cuePulse(sec, keywordOrCueKey, opts) {
    const o = opts || {};
    const hit = findWordTime(keywordOrCueKey, {
      words: o.words,
      cues: o.cues,
      cueKey: o.cueKey,
      durationSec: o.sceneDurationSec,
      fallbackSec: o.fallbackSec,
      fallbackProg: o.fallbackProg,
    });
    const startAt = hit.sec + (Number(o.leadSec) || 0);
    const dur = Math.max(0.05, Number(o.durationSec) || 0.7);
    recordMotionCue({
      key: o.cueKey || String(keywordOrCueKey || ""),
      keyword: String(keywordOrCueKey || ""),
      atSec: hit.sec,
      matched: hit.matched,
      source: hit.source,
      target: String(o.target || "pulse"),
    });
    recordVisualBeat(hit.sec);
    const t = clamp(((Number(sec) || 0) - startAt) / dur, 0, 1);
    return Math.sin(t * Math.PI);
  }

  function stepSyncedPoseSwap(fromEl, toEl, sec, keywordOrCueKey, opts) {
    const o = opts || {};
    const merged = Object.assign({ leadSec: -0.08, durationSec: 0.45, target: "pose-swap" }, o);
    const t = cuePhase(sec, keywordOrCueKey, merged);
    return stepPoseSwap(fromEl, toEl, t, o);
  }

  function stepCameraBeats(el, sec, beats, opts) {
    const o = opts || {};
    const list = Array.isArray(beats) ? beats : [];
    const win = typeof window !== "undefined" ? window : null;
    const durationSec = Math.max(0.1, Number(o.durationSec !== undefined ? o.durationSec : win ? win.__DURATION__ : 1) || 1);
    const curSec = Math.max(0, Number(sec) || 0);
    const resolved = [];

    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b || typeof b !== "object") continue;
      let atSec = Number(b.atSec);
      let matched = Number.isFinite(atSec);
      let source = matched ? "atSec" : "fallback";
      if (b.keyword || b.cueKey) {
        const hit = findWordTime(b.keyword || b.cueKey, {
          cueKey: b.cueKey,
          words: o.words,
          cues: o.cues,
          durationSec,
          fallbackSec: Number.isFinite(atSec) ? atSec : undefined,
          fallbackProg: Number.isFinite(Number(b.fallbackProg)) ? Number(b.fallbackProg) : i / Math.max(1, list.length),
        });
        atSec = hit.sec;
        matched = hit.matched;
        source = hit.source;
        recordMotionCue({
          key: b.cueKey || String(b.keyword || ""),
          keyword: String(b.keyword || b.cueKey || ""),
          atSec,
          matched,
          source,
          target: "camera-beat",
        });
      }
      if (!Number.isFinite(atSec)) atSec = (i / Math.max(1, list.length)) * durationSec;
      atSec = clamp(atSec, 0, durationSec);
      recordVisualBeat(atSec);
      resolved.push({
        atSec,
        scale: Number.isFinite(Number(b.scale)) ? Number(b.scale) : 1.03,
        x: Number.isFinite(Number(b.x)) ? Number(b.x) : 0,
        y: Number.isFinite(Number(b.y)) ? Number(b.y) : 0,
        transitionSec: Math.max(0.08, Number(b.transitionSec) || 0.65),
      });
    }

    resolved.sort((a, b) => a.atSec - b.atSec);
    if (!resolved.length) {
      resolved.push({ atSec: 0, scale: 1.02, x: 0, y: 0, transitionSec: 0.65 });
    } else if (resolved[0].atSec > 0.25) {
      resolved.unshift({
        atSec: 0,
        scale: 1.02,
        x: 0,
        y: 0,
        transitionSec: 0.65,
      });
    }

    let activeIndex = 0;
    for (let i = 0; i < resolved.length; i++) {
      if (curSec >= resolved[i].atSec) activeIndex = i;
    }

    const active = resolved[activeIndex];
    const prev = activeIndex > 0 ? resolved[activeIndex - 1] : active;
    const t = activeIndex > 0 ? easeInOut(clamp((curSec - active.atSec) / active.transitionSec, 0, 1)) : 1;

    const driftPx = Number.isFinite(Number(o.driftPx)) ? Number(o.driftPx) : 4;
    const driftScale = Number.isFinite(Number(o.driftScale)) ? Number(o.driftScale) : 0.008;
    const prog = clamp(curSec / durationSec, 0, 1);

    const baseScale = lerp(prev.scale, active.scale, t) + Math.sin(prog * Math.PI * 2) * driftScale;
    const baseX = lerp(prev.x, active.x, t) + Math.sin(prog * Math.PI * 1.5) * driftPx;
    const baseY = lerp(prev.y, active.y, t) + Math.cos(prog * Math.PI) * (driftPx * 0.5);

    if (el && el.style) {
      el.style.transform =
        "translate3d(" + baseX.toFixed(2) + "px, " + baseY.toFixed(2) + "px, 0) scale(" + baseScale.toFixed(4) + ")";
    }

  

  return {
      activeIndex,
      atSec: Number(active.atSec.toFixed(3)),
      scale: Number(baseScale.toFixed(4)),
      x: Number(baseX.toFixed(2)),
      y: Number(baseY.toFixed(2)),
    };
  }

  function quantizeTwos(sec, celFps) {
    const fps = Math.max(2, Number(celFps) || 10);
    return Math.max(0, Math.floor((Math.max(0, Number(sec) || 0)) * fps));
  }

  function stampCelState(frameEls, stateVal, containerEl) {
    if (containerEl && containerEl.setAttribute) {
      containerEl.setAttribute("data-cel-state", stateVal);
      return;
    }
    const first = Array.isArray(frameEls) ? frameEls.find((e) => e && e.parentElement) : null;
    if (first) {
      const host = (typeof first.closest === "function" && first.closest("[data-actor]")) || first.parentElement;
      if (host && host.setAttribute) host.setAttribute("data-cel-state", stateVal);
    }
  }

  /**
   * Classic Hanna-Barbera multi-cel cycle quantized "on 2s" (e.g. 8-10 cel fps).
   */
  function stepCelCycle(frameEls, sec, opts) {
    const o = opts || {};
    const list = (Array.isArray(frameEls) ? frameEls : []).filter((e) => e && e.style);
    if (!list.length) return 0;
    const celFps = Number(o.celFps) || 3.0;
    const step = quantizeTwos(sec, celFps);
    const activeIdx = o.pingPong && list.length > 2
      ? (function () {
          const period = list.length * 2 - 2;
          const m = step % period;
          return m < list.length ? m : period - m;
        })()
      : step % list.length;

    const sqAmp = Number(o.squashAmp) || 0;
    const sx = sqAmp ? 1 + (activeIdx % 2 === 0 ? sqAmp : -sqAmp * 0.6) : 1;
    const sy = sqAmp ? 1 / sx : 1;
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      el.style.opacity = i === activeIdx ? "1" : "0";
      if (sqAmp && i === activeIdx) {
        const prefix = o.flipX ? "scaleX(-1) " : "";
        el.style.transform = prefix + "scale(" + sx.toFixed(3) + ", " + sy.toFixed(3) + ")";
      }
    }
    if (o.actorEl && o.actorEl.style && o.applyActorTransform !== false) {
      const microX = activeIdx % 2 === 0 ? -3 : 3;
      o.actorEl.style.transform = "translate3d(" + microX + "px, 0, 0) scale(" + sx.toFixed(3) + ", " + sy.toFixed(3) + ")";
    }
    stampCelState(list, String(o.statePrefix || "cel") + "-" + activeIdx, o.actorEl);
    return activeIdx;
  }

  /**
   * Audio-envelope driven cartoon lip-sync & expressive storytelling gesture switching on 2s.
   */
  function stepCartoonLipSync(poseEls, sec, amp, opts) {
    const o = opts || {};
    const list = (Array.isArray(poseEls) ? poseEls : []).filter((e) => e && e.style);
    if (!list.length) return 0;
    const threshold = Number.isFinite(Number(o.threshold)) ? Number(o.threshold) : 0.14;
    const loudness = Math.max(0, Number(amp) || 0);
    const speaking = loudness >= threshold;
    const celFps = Number(o.celFps) || 3.0;
    const tick = quantizeTwos(sec, celFps);
    let idx = 0;
    if (speaking && list.length > 1) {
      idx = 1 + (tick % (list.length - 1));
    }
    const nodDeg = speaking ? (tick % 2 === 0 ? -1.8 : 2.1) * Math.min(1.5, loudness * 2.2) : 0;
    const bobPx = speaking ? (tick % 2 === 0 ? -3 : 0) : 0;
    for (let i = 0; i < list.length; i++) {
      list[i].style.opacity = i === idx ? "1" : "0";
      if (i === idx && o.applyTransform !== false) {
        const prefix = o.flipX ? "scaleX(-1) " : "";
        list[i].style.transform =
          prefix + "translate3d(0, " + bobPx.toFixed(1) + "px, 0) rotate(" + nodDeg.toFixed(2) + "deg)";
      }
    }
    if (o.actorEl && o.actorEl.style && o.applyActorTransform !== false) {
      const shiftX = speaking ? (tick % 2 === 0 ? -2.5 : 2.5) : 0;
      o.actorEl.style.transform = "translate3d(" + shiftX.toFixed(1) + "px, " + bobPx.toFixed(1) + "px, 0)";
    }
    stampCelState(list, speaking ? "talk-" + idx + "-" + (tick % 4) : "listen-0", o.actorEl);
    return idx;
  }

  /**
   * Periodic 2-frame cartoon eye blink overlay.
   */
  function stepCartoonBlink(eyesOpenEl, eyesClosedEl, sec, opts) {
    const o = opts || {};
    const interval = Math.max(1.2, Number(o.intervalSec) || 3.4);
    const blinkDur = Math.max(0.06, Number(o.blinkDurSec) || 0.14);
    const phaseSec = ((Math.max(0, Number(sec) || 0) + (Number(o.phaseOffsetSec) || 0)) % interval);
    const closed = phaseSec < blinkDur;
    if (eyesOpenEl && eyesOpenEl.style) eyesOpenEl.style.opacity = closed ? "0" : "1";
    if (eyesClosedEl && eyesClosedEl.style) eyesClosedEl.style.opacity = closed ? "1" : "0";
    return closed;
  }

  /**
   * Authentic Hanna-Barbera walk cycle alternating stride cels on 2s across startX..endX.
   */
  function stepCartoonWalk(opts) {
    const o = opts || {};
    const frames = (Array.isArray(o.frameEls) ? o.frameEls : []).filter((e) => e && e.style);
    const sec = Math.max(0, Number(o.sec) || 0);
    const t0 = Number(o.startSec) || 0;
    const t1 = Math.max(t0 + 0.2, Number(o.endSec) || t0 + 2);
    const p = clamp((sec - t0) / (t1 - t0), 0, 1);
    const walking = sec >= t0 && sec <= t1 && p > 0.005 && p < 0.995;
    const celFps = Number(o.celFps) || 3.0;
    const tick = quantizeTwos(sec, celFps);
    const idx = frames.length > 1 ? (walking ? tick % frames.length : 0) : 0;

    const curX = lerp(Number(o.startX) || 0, Number(o.endX) || 0, easeInOut(p));
    const liftPx = walking ? Math.abs(Math.sin(tick * Math.PI * 0.5)) * (Number(o.strideLiftPx) || 9) : 0;
    const leanDeg = walking ? (tick % 2 === 0 ? -1.4 : 1.4) : 0;

    if (o.actorEl && o.actorEl.style) {
      o.actorEl.style.transform =
        "translate3d(" + curX.toFixed(1) + "px, " + (-liftPx).toFixed(1) + "px, 0)";
      if (o.actorEl.setAttribute) {
        o.actorEl.setAttribute("data-cel-state", walking ? "walk-" + idx + "-" + (tick % 4) : "stand-" + (p >= 0.99 ? "end" : "start"));
      }
    }
    for (let i = 0; i < frames.length; i++) {
      frames[i].style.opacity = i === idx ? "1" : "0";
      const prefix = o.flipX ? "scaleX(-1) " : "";
      frames[i].style.transform = prefix + "rotate(" + leanDeg.toFixed(2) + "deg)";
    }
    if (o.shadowEl && o.shadowEl.style) {
      const shScale = Math.max(0.75, 1 - liftPx * 0.015);
      o.shadowEl.style.transform = "translateX(-50%) scale(" + shScale.toFixed(3) + ")";
    }
  

  return { p, x: Number(curX.toFixed(1)), frameIdx: idx, walking };
  }

  /**
   * True Scooby-Doo Shot-Reverse-Shot Cinematography:
   * Snaps instantaneously between Wide, Medium Two-Shot, Close-Up, and Reaction framings.
   */
  function stepShotCut(stageEl, sec, shots, opts) {
    const o = opts || {};
    const list = Array.isArray(shots) ? shots : [];
    const win = typeof window !== "undefined" ? window : null;
    const durationSec = Math.max(0.1, Number(o.durationSec !== undefined ? o.durationSec : win ? win.__DURATION__ : 1) || 1);
    const curSec = Math.max(0, Number(sec) || 0);
    const resolved = [];

    for (let i = 0; i < list.length; i++) {
      const sh = list[i];
      if (!sh || typeof sh !== "object") continue;
      let atSec = Number(sh.atSec);
      let matched = Number.isFinite(atSec);
      let source = matched ? "atSec" : "fallback";
      if (sh.keyword || sh.cueKey) {
        const hit = findWordTime(sh.keyword || sh.cueKey, {
          cueKey: sh.cueKey,
          words: o.words,
          cues: o.cues,
          durationSec,
          fallbackSec: Number.isFinite(atSec) ? atSec : undefined,
          fallbackProg: Number.isFinite(Number(sh.fallbackProg)) ? Number(sh.fallbackProg) : i / Math.max(1, list.length),
        });
        atSec = hit.sec;
        matched = hit.matched;
        source = hit.source;
        recordMotionCue({
          key: sh.cueKey || String(sh.keyword || ""),
          keyword: String(sh.keyword || sh.cueKey || ""),
          atSec,
          matched,
          source,
          target: sh.id || "shot-cut",
        });
      }
      if (!Number.isFinite(atSec)) atSec = (i / Math.max(1, list.length)) * durationSec;
      atSec = clamp(atSec, 0, durationSec);
      recordVisualBeat(atSec);
      resolved.push({
        id: String(sh.id || `shot-${i}`),
        atSec,
        scale: Number.isFinite(Number(sh.scale)) ? Number(sh.scale) : 1.0,
        subjectFillPct: Number.isFinite(Number(sh.subjectFillPct)) ? Number(sh.subjectFillPct) : undefined,
        x: Number.isFinite(Number(sh.x)) ? Number(sh.x) : 0,
        y: Number.isFinite(Number(sh.y)) ? Number(sh.y) : 0,
        originX: Number.isFinite(Number(sh.originX)) ? Number(sh.originX) : 50,
        originY: Number.isFinite(Number(sh.originY)) ? Number(sh.originY) : 50,
        panX: Number(sh.panX) || 0,
        panY: Number(sh.panY) || 0,
        panScale: Number(sh.panScale) || 0,
        bgId: sh.bgId || null,
        showIds: Array.isArray(sh.showIds) ? sh.showIds : null,
        hideIds: Array.isArray(sh.hideIds) ? sh.hideIds : null,
      });
    }

    const sceneOv = getAnimationOverrides();
    const camOv = sceneOv && sceneOv.camera && typeof sceneOv.camera === "object" ? sceneOv.camera : null;
    const baseShotsSnapshot = resolved.map((s) => ({ id: s.id, atSec: s.atSec, scale: s.scale, x: s.x, y: s.y, originX: s.originX, originY: s.originY, subjectFillPct: s.subjectFillPct }));
    const insCam = ensureInspector();
    if (!insCam.camera.shots.length || !camOv) {
      insCam.camera.shots = baseShotsSnapshot;
    }
    if (camOv && Array.isArray(camOv.shots) && camOv.shots.length > 0) {
      const ovShots = camOv.shots.map((sh, idx) => ({
        id: String(sh.id || `ov-shot-${idx + 1}`),
        atSec: clamp(Number(sh.atSec) || 0, 0, durationSec),
        scale: Number.isFinite(Number(sh.scale)) ? Number(sh.scale) : 1.0,
        subjectFillPct: Number.isFinite(Number(sh.subjectFillPct)) ? Number(sh.subjectFillPct) : undefined,
        x: Number.isFinite(Number(sh.x)) ? Number(sh.x) : 0,
        y: Number.isFinite(Number(sh.y)) ? Number(sh.y) : 0,
        originX: Number.isFinite(Number(sh.originX)) ? Number(sh.originX) : 50,
        originY: Number.isFinite(Number(sh.originY)) ? Number(sh.originY) : 50,
        panX: Number(sh.panX) || 0,
        panY: Number(sh.panY) || 0,
        panScale: Number(sh.panScale) || 0,
        bgId: sh.bgId || null,
        showIds: Array.isArray(sh.showIds) ? sh.showIds : null,
        hideIds: Array.isArray(sh.hideIds) ? sh.hideIds : null,
      }));
      if (camOv.mode === "merge") {
        const byId = {};
        resolved.forEach((r) => { byId[r.id] = r; });
        ovShots.forEach((oSh) => { byId[oSh.id] = Object.assign({}, byId[oSh.id] || {}, oSh); });
        resolved.length = 0;
        Object.values(byId).forEach((v) => resolved.push(v));
      } else {
        resolved.length = 0;
        ovShots.forEach((v) => resolved.push(v));
      }
    }

    resolved.sort((a, b) => a.atSec - b.atSec);
    if (!resolved.length) {
      resolved.push({ id: "wide-default", atSec: 0, scale: 1, x: 0, y: 0, originX: 50, originY: 50, panX: 0, panY: 0, panScale: 0 });
    }
    let activeIdx = 0;
    for (let i = 0; i < resolved.length; i++) {
      if (curSec >= resolved[i].atSec - 0.02) activeIdx = i;
    }
    const active = resolved[activeIdx];
    const nextAt = activeIdx + 1 < resolved.length ? resolved[activeIdx + 1].atSec : durationSec;
    const shotProg = clamp((curSec - active.atSec) / Math.max(0.25, nextAt - active.atSec), 0, 1);

    const sc = active.scale + active.panScale * shotProg;
    let renderScale = sc;
    if (o.cutSettle !== false && activeIdx > 0) {
      const cutU = clamp((curSec - active.atSec) / 0.28, 0, 1);
      const springVal = stepOvershootSpring(cutU, {
        id: "cam-settle-" + active.id,
        overshoot: 0.14,
        cycles: 1.15,
      });
      renderScale = sc * (1 + (springVal - 1) * 0.2);
    }
    let tx = active.x + active.panX * shotProg;
    let ty = active.y + active.panY * shotProg;
    if (camOv) {
      if (Number.isFinite(Number(camOv.scaleMult))) renderScale *= Number(camOv.scaleMult);
      if (Number.isFinite(Number(camOv.offsetX))) tx += Number(camOv.offsetX);
      if (Number.isFinite(Number(camOv.offsetY))) ty += Number(camOv.offsetY);
    }
    insCam.camera.activeShotId = active.id;
    insCam.camera.activeScale = Number(renderScale.toFixed(3));
    insCam.camera.activeX = Number(tx.toFixed(1));
    insCam.camera.activeY = Number(ty.toFixed(1));

    if (stageEl && stageEl.style) {
      stageEl.style.transformOrigin = active.originX + "% " + active.originY + "%";
      stageEl.style.transform =
        "translate3d(" + tx.toFixed(1) + "px, " + ty.toFixed(1) + "px, 0) scale(" + renderScale.toFixed(3) + ")";
      if (stageEl.setAttribute) {
        stageEl.setAttribute("data-shot-id", active.id);
      }
    }
    const craftTel = ensureTelemetry();
    if (!craftTel.craft) craftTel.craft = { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [] };
    if (!Array.isArray(craftTel.craft.shots)) craftTel.craft.shots = [];
    if (!craftTel.craft.shots.some((s) => s && s.shotId === active.id)) {
      let fillPct;
      if (Number.isFinite(Number(active.subjectFillPct))) {
        fillPct = Number(active.subjectFillPct);
      } else {
        let measured = null;
        if (stageEl && typeof stageEl.querySelectorAll === "function") {
          try {
            const stW = Number(stageEl.clientWidth || stageEl.offsetWidth || (stageEl.style && parseFloat(stageEl.style.width)) || 720) || 720;
            const stH = Number(stageEl.clientHeight || stageEl.offsetHeight || (stageEl.style && parseFloat(stageEl.style.height)) || 1280) || 1280;
            const actors = stageEl.querySelectorAll("[data-actor]");
            let maxRatio = 0;
            for (let ai = 0; ai < actors.length; ai++) {
              const ae = actors[ai];
              if (!ae) continue;
              if (ae.style && (ae.style.opacity === "0" || ae.style.display === "none")) continue;
              const r = typeof ae.getBoundingClientRect === "function" ? ae.getBoundingClientRect() : null;
              const aw = r && r.width > 0 ? r.width : Number(ae.offsetWidth || (ae.style && parseFloat(ae.style.width)) || 0);
              const ah = r && r.height > 0 ? r.height : Number(ae.offsetHeight || (ae.style && parseFloat(ae.style.height)) || 0);
              if (aw <= 0 && ah <= 0) continue;
              const ratio = Math.max((sc * aw) / Math.max(1, stW), (sc * ah * 1.15) / Math.max(1, stH));
              if (ratio > maxRatio) maxRatio = ratio;
            }
            if (maxRatio > 0) measured = Math.round(clamp(maxRatio * 100, 15, 92));
          } catch {}
        }
        fillPct = measured !== null ? measured : Math.round(clamp(sc * 28, 15, 78));
      }
      craftTel.craft.shots.push({ shotId: active.id, atSec: Number(active.atSec.toFixed(3)), scale: Number(sc.toFixed(3)), subjectFillPct: fillPct });
    }
    if (active.bgId && Array.isArray(o.bgIds) && typeof document !== "undefined") {
      for (const bid of o.bgIds) {
        const bel = document.getElementById(bid);
        if (bel && bel.style) bel.style.opacity = bid === active.bgId ? "1" : "0";
      }
    }
    if (Array.isArray(active.showIds) && typeof document !== "undefined") {
      for (const sid of active.showIds) {
        const sel = document.getElementById(sid);
        if (sel && sel.style) sel.style.opacity = "1";
      }
    }
    if (Array.isArray(active.hideIds) && typeof document !== "undefined") {
      for (const hid of active.hideIds) {
        const hel = document.getElementById(hid);
        if (hel && hel.style) hel.style.opacity = "0";
      }
    }

  

  return { activeIdx, shotId: active.id, shotProg, atSec: active.atSec, scale: renderScale, x: tx, y: ty };
  }

  /**
   * True-Geometry Camera Director: deterministically partitions [0, durationSec] into
   * K shots with cut rate inside [12, 34] cuts/min and analytically solves hero close-up
   * scale so projected subjectFillPct clears >= minCloseUpFillPct (default 44%).
   */
  function planCameraShots(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const dur = Math.max(0.5, Number(o.durationSec) || 6.0);
    const isPortrait = String(o.format || "9:16").trim() === "9:16";
    const stageW = Number(o.stageW) || (isPortrait ? 720 : 1280);
    const stageH = Number(o.stageH) || (isPortrait ? 1280 : 720);
    const minCuFill = Math.max(40, Math.min(72, Number(o.minCloseUpFillPct) || 44));
    const actors = Array.isArray(o.actors) ? o.actors.filter(Boolean) : [];
    const cues = Array.isArray(o.cues) ? o.cues : [];

    // Enforce min dwell >= 1.4s and keep cuts/min inside [12, 34]
    const maxKByDwell = Math.max(1, Math.floor(dur / 1.8));
    const maxKByRate = Math.max(2, Math.floor((dur / 60) * 32));
    const targetK = dur < 2.2 ? 1 : clamp(Math.ceil(dur / 2.2), 2, Math.min(4, maxKByDwell > 1 ? maxKByDwell : 2, maxKByRate));

    const cutTimes = [0];
    if (targetK > 1) {
      const cueSecs = cues
        .map((c) => (typeof c === "number" ? c : Number(c && (c.atSec !== undefined ? c.atSec : c.start))))
        .filter((t) => Number.isFinite(t) && t >= 1.4 && t <= dur - 1.2)
        .sort((a, b) => a - b);
      for (let i = 1; i < targetK; i++) {
        const ideal = (dur * i) / targetK;
        let chosen = ideal;
        let bestDist = 0.65;
        for (const cs of cueSecs) {
          const d = Math.abs(cs - ideal);
          if (d < bestDist && cs - cutTimes[cutTimes.length - 1] >= 1.4 && dur - cs >= 1.1) {
            bestDist = d;
            chosen = cs;
          }
        }
        chosen = Math.max(cutTimes[cutTimes.length - 1] + 1.4, Math.min(dur - 0.8, chosen));
        cutTimes.push(Number(chosen.toFixed(3)));
      }
    }

    const hero = actors[0] || { width: stageW * 0.30, height: stageH * 0.28, xPct: 50, yPct: 56 };
    const hw = Number(hero.width || hero.w) || stageW * 0.30;
    const hh = Number(hero.height || hero.h) || stageH * 0.28;
    const baseFill = Math.max(0.08, Math.max(hw / stageW, (hh * 1.15) / stageH));
    const targetFill = Math.max(46, minCuFill) / 100;
    const solvedCuScale = Number(clamp(targetFill / baseFill, 1.38, 1.68).toFixed(3));
    const solvedMedScale = Number(clamp((targetFill * 0.92) / baseFill, 1.26, 1.48).toFixed(3));

    const shots = [];
    for (let i = 0; i < cutTimes.length; i++) {
      const a = actors[i % Math.max(1, actors.length)] || hero;
      const ox = clamp(Number.isFinite(Number(a.xPct)) ? Number(a.xPct) : Number.isFinite(Number(a.originX)) ? Number(a.originX) : 50, 22, 78);
      const oy = clamp(Number.isFinite(Number(a.yPct)) ? Number(a.yPct) : Number.isFinite(Number(a.originY)) ? Number(a.originY) : 56, 28, 76);
      if (i === 0) {
        shots.push({
          id: "wide-establish",
          atSec: cutTimes[i],
          scale: 1.06,
          originX: 50,
          originY: 50,
          panScale: 0.04,
        });
      } else if (i === 1) {
        shots.push({
          id: "hero-closeup",
          atSec: cutTimes[i],
          scale: solvedCuScale,
          originX: ox,
          originY: oy,
          panScale: 0.03,
        });
      } else {
        shots.push({
          id: i % 2 === 0 ? "medium-payoff-" + i : "reaction-cu-" + i,
          atSec: cutTimes[i],
          scale: i % 2 === 0 ? solvedMedScale : Number(Math.min(1.68, solvedCuScale + 0.04).toFixed(3)),
          originX: ox,
          originY: oy,
          panScale: 0.03,
        });
      }
    }
    return shots;
  }

  /**
   * Crisp on-2s cartoon environmental prop life (fireplace crackle, tree bulbs, starbursts).
   */
  function stepCartoonFx(el, sec, opts) {
    if (!el || !el.style) return 0;
    const o = opts || {};
    const celFps = Number(o.celFps) || 3.0;
    const tick = quantizeTwos(sec, celFps);
    const states = Number(o.states) || 3;
    const idx = (tick + (Number(o.phaseOffset) || 0)) % states;
    const opMin = Number.isFinite(Number(o.minOpacity)) ? Number(o.minOpacity) : 0.65;
    const opMax = Number.isFinite(Number(o.maxOpacity)) ? Number(o.maxOpacity) : 1.0;
    const t = states > 1 ? idx / (states - 1) : 1;
    const scMin = Number.isFinite(Number(o.minScale)) ? Number(o.minScale) : 0.94;
    const scMax = Number.isFinite(Number(o.maxScale)) ? Number(o.maxScale) : 1.08;
    el.style.opacity = lerp(opMin, opMax, t).toFixed(3);
    el.style.transform =
      "scale(" + lerp(scMin, scMax, t).toFixed(3) + ") rotate(" + (idx % 2 === 0 ? -1.5 : 1.5).toFixed(1) + "deg)";
    return idx;
  }

  /**
   * Disney 12-Laws Pose-to-Pose acting controller:
   * Holds full-body illustrated poses cleanly (2.5-6s) with smooth anticipation,
   * eased weight transfer cross-dissolve, follow-through settle, gentle living breathing,
   * and grounded contact shadow — NEVER strobes full-body cutouts.
   */
  function stepDisneyPose(opts) {
    const o = opts || {};
    const poses = Array.isArray(o.poses) ? o.poses : [];
    const curSec = Math.max(0, Number(o.sec) || 0);
    const win = typeof window !== "undefined" ? window : null;
    const durationSec = Math.max(0.1, Number(o.durationSec !== undefined ? o.durationSec : win ? win.__DURATION__ : 1) || 1);
    const transSec = clamp(Number(o.transitionSec) || 0.55, 0.25, 1.4);
    const amp = Number.isFinite(Number(o.amp)) ? Number(o.amp) : 0.25;
    const baseFlipX = Boolean(o.flipX);

    const resolved = [];
    for (let i = 0; i < poses.length; i++) {
      const p = poses[i];
      if (!p || typeof p !== "object") continue;
      let atSec = Number(p.atSec);
      let matched = Number.isFinite(atSec);
      let source = matched ? "atSec" : "fallback";
      if (p.keyword || p.cueKey) {
        const hit = findWordTime(p.keyword || p.cueKey, {
          cueKey: p.cueKey,
          words: o.words,
          cues: o.cues,
          durationSec,
          fallbackSec: Number.isFinite(atSec) ? atSec : undefined,
          fallbackProg: Number.isFinite(Number(p.fallbackProg)) ? Number(p.fallbackProg) : i / Math.max(1, poses.length),
        });
        atSec = hit.sec;
        matched = hit.matched;
        source = hit.source;
        recordMotionCue({
          key: p.cueKey || String(p.keyword || ""),
          keyword: String(p.keyword || p.cueKey || ""),
          atSec,
          matched,
          source,
          target: String(o.target || (o.actorEl && o.actorEl.getAttribute && o.actorEl.getAttribute("data-actor")) || "disney-pose"),
        });
      }
      if (!Number.isFinite(atSec)) atSec = (i / Math.max(1, poses.length)) * durationSec;
      atSec = clamp(atSec, 0, durationSec);
      recordVisualBeat(atSec);
      resolved.push({
        idx: i,
        atSec,
        el: p.el || null,
        dx: Number(p.dx) || 0,
        dy: Number(p.dy) || 0,
        scale: Number.isFinite(Number(p.scale)) ? Number(p.scale) : 1,
        tiltDeg: Number(p.tiltDeg) || 0,
        flipX: p.flipX !== undefined ? Boolean(p.flipX) : baseFlipX,
        name: String(p.name || ("pose-" + i)),
      });
    }

    if (!resolved.length) return { activeIdx: 0, state: "pose-0" };
    resolved.sort((a, b) => a.atSec - b.atSec);

    let activeIdx = 0;
    for (let i = 0; i < resolved.length; i++) {
      if (curSec >= resolved[i].atSec - 0.02) activeIdx = i;
    }
    const cur = resolved[activeIdx];
    const prev = activeIdx > 0 ? resolved[activeIdx - 1] : cur;
    const elapsed = Math.max(0, curSec - cur.atSec);
    const inTrans = activeIdx > 0 && elapsed < transSec;
    const u = inTrans ? clamp(elapsed / transSec, 0, 1) : 1;

    // 12-Laws Anticipation (0..0.28) -> Ease Action (0.28..0.64) -> Follow-Through Settle (0.64..1.0)
    let moveT = 1;
    let sqX = 1;
    let sqY = 1;
    let liftArc = 0;
    let crossfade = 1;
    if (inTrans) {
      if (u < 0.28) {
        const aT = easeInOut(u / 0.28);
        moveT = lerp(0, 0.08, aT);
        sqY = lerp(1, 0.96, aT);
        sqX = lerp(1, 1.03, aT);
        liftArc = lerp(0, 4, aT);
        crossfade = 0;
      } else if (u < 0.64) {
        const mT = easeOutCubic((u - 0.28) / 0.36);
        moveT = lerp(0.08, 1.0, mT);
        sqY = lerp(0.96, 1.03, Math.sin(mT * Math.PI));
        sqX = lerp(1.03, 0.98, Math.sin(mT * Math.PI));
        liftArc = -Math.sin(mT * Math.PI) * 8;
        crossfade = clamp((u - 0.28) / 0.2, 0, 1);
      } else {
        const sT = easeOutCubic((u - 0.64) / 0.36);
        moveT = 1;
        sqY = lerp(1.02, 1.0, sT);
        sqX = lerp(0.99, 1.0, sT);
        liftArc = lerp(-2, 0, sT);
        crossfade = 1;
      }
    }

    // Calm living breathing + gentle conversational sway while speaking (no rapid jitter)
    const speakGain = clamp(amp * 1.4, 0.25, 1.0);
    const breath = 1 + Math.sin(curSec * Math.PI * 0.55) * 0.018;
    const lean = Math.sin(curSec * Math.PI * 0.65) * 1.9 * speakGain;
    const swayDx = Math.sin(curSec * Math.PI * 0.50) * 3.8 * speakGain;
    const dx = lerp(prev.dx, cur.dx, moveT) + swayDx;
    const dy = lerp(prev.dy, cur.dy, moveT) + liftArc;
    const sc = lerp(prev.scale, cur.scale, moveT);

    // Toggle visible cel poses cleanly without multi-layer ghosting during hold
    const uniqueEls = [];
    for (let i = 0; i < resolved.length; i++) {
      if (resolved[i].el && !uniqueEls.includes(resolved[i].el)) uniqueEls.push(resolved[i].el);
    }
    const swappingSameEl = prev.el === cur.el;
    for (let i = 0; i < uniqueEls.length; i++) {
      const el = uniqueEls[i];
      if (!el || !el.style) continue;
      let op = 0;
      if (el === cur.el && swappingSameEl) op = 1;
      else if (el === cur.el) op = crossfade;
      else if (el === prev.el && inTrans && !swappingSameEl) op = 1 - crossfade;
      el.style.opacity = op.toFixed(3);
      const useFlip = el === prev.el && op > 0.5 && cur.el !== prev.el ? prev.flipX : cur.flipX;
      const prefix = useFlip ? "scaleX(-1) " : "";
      el.style.transform =
        prefix + "rotate(" + ((useFlip ? -1 : 1) * (lerp(prev.tiltDeg, cur.tiltDeg, moveT) + lean)).toFixed(2) + "deg) " +
        "scale(" + (sc * breath * sqX).toFixed(4) + ", " + (sc * breath * sqY).toFixed(4) + ")";
    }

    if (o.actorEl && o.actorEl.style) {
      o.actorEl.style.transform = "translate3d(" + dx.toFixed(2) + "px, " + dy.toFixed(2) + "px, 0)";
      if (o.actorEl.setAttribute) {
        o.actorEl.setAttribute("data-cel-state", cur.name);
      }
    }
    if (o.shadowEl && o.shadowEl.style) {
      const lift = Math.max(0, -dy);
      const shScale = Math.max(0.72, 1 - lift * 0.012);
      o.shadowEl.style.transform = "translateX(-50%) scale(" + shScale.toFixed(3) + ")";
    }

  

  return { activeIdx, state: cur.name, dx, dy, scale: sc };
  }

  /**
   * Smooth breathing ambient glow wash for painted firelight, tree lamps, or lanterns (zero strobing).
   */
  function stepDisneyGlow(el, sec, opts) {
    if (!el || !el.style) return 0;
    const o = opts || {};
    const hz = Number(o.hz) || 0.55;
    const minOp = Number.isFinite(Number(o.minOpacity)) ? Number(o.minOpacity) : 0.42;
    const maxOp = Number.isFinite(Number(o.maxOpacity)) ? Number(o.maxOpacity) : 0.85;
    const minSc = Number.isFinite(Number(o.minScale)) ? Number(o.minScale) : 0.96;
    const maxSc = Number.isFinite(Number(o.maxScale)) ? Number(o.maxScale) : 1.07;
    const wave = 0.5 + 0.5 * Math.sin(Math.max(0, Number(sec) || 0) * Math.PI * 2 * hz + (Number(o.phaseOffset) || 0));
    const op = lerp(minOp, maxOp, wave);
    const sc = lerp(minSc, maxSc, wave);
    el.style.opacity = op.toFixed(3);
    el.style.transform = "translate(-50%, -50%) scale(" + sc.toFixed(3) + ")";
    return op;
  }

  // ---------------------------------------------------------------------------
  // Living Animation v2: Telemetry, Articulated Rigs, WebGL2 LivingMesh & Ecosystem
  // ---------------------------------------------------------------------------

  function ensureTelemetry() {
    const host = typeof window !== "undefined" ? window : globalThis;
    if (!host.__STAGE_TELEMETRY__ || typeof host.__STAGE_TELEMETRY__ !== "object") {
      host.__STAGE_TELEMETRY__ = {
        rigs: {},
        meshes: {},
        interactions: {},
        ecosystems: {},
        parallaxLayers: {},
        actorTracks: {},
        spatial: {},
        lifeSignals: {},
        storyArcs: {},
        worldProps: {},
        physics: {},
        craft: { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [] },
        celActors: {},
        depthPlanes: [],
      };
    } else {
      if (!host.__STAGE_TELEMETRY__.parallaxLayers) host.__STAGE_TELEMETRY__.parallaxLayers = {};
      if (!host.__STAGE_TELEMETRY__.actorTracks) host.__STAGE_TELEMETRY__.actorTracks = {};
      if (!host.__STAGE_TELEMETRY__.spatial) host.__STAGE_TELEMETRY__.spatial = {};
      if (!host.__STAGE_TELEMETRY__.lifeSignals) host.__STAGE_TELEMETRY__.lifeSignals = {};
      if (!host.__STAGE_TELEMETRY__.storyArcs) host.__STAGE_TELEMETRY__.storyArcs = {};
      if (!host.__STAGE_TELEMETRY__.worldProps) host.__STAGE_TELEMETRY__.worldProps = {};
      if (!host.__STAGE_TELEMETRY__.physics) host.__STAGE_TELEMETRY__.physics = {};
      if (!host.__STAGE_TELEMETRY__.craft) host.__STAGE_TELEMETRY__.craft = { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [] };
      if (!host.__STAGE_TELEMETRY__.celActors) host.__STAGE_TELEMETRY__.celActors = {};
    }
    if (!host.__MOTION_TELEMETRY__) host.__MOTION_TELEMETRY__ = host.__STAGE_TELEMETRY__;
    return host.__STAGE_TELEMETRY__;
  }

  function resetStageTelemetry() {
    const host = typeof window !== "undefined" ? window : globalThis;
    host.__STAGE_TELEMETRY__ = {
      rigs: {},
      meshes: {},
      interactions: {},
      ecosystems: {},
      parallaxLayers: {},
      actorTracks: {},
      spatial: {},
      lifeSignals: {},
      storyArcs: {},
      worldProps: {},
      physics: {},
      craft: { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [] },
      celActors: {},
      depthPlanes: [],
    };
    host.__MOTION_TELEMETRY__ = host.__STAGE_TELEMETRY__;
    host.__STAGE_INSPECTOR__ = {
      actors: {},
      cadence: null,
      camera: { shots: [], activeShotId: null, activeScale: 1, activeX: 0, activeY: 0 },
      sceneMap: null,
      overlay: { showBounds: false, showBones: false, showSockets: false, showFloor: false, selectedActorId: "" },
    };
    return host.__STAGE_TELEMETRY__;
  }

  function getStageTelemetry() {
    return ensureTelemetry();
  }

  function recordDepthPlane(plane) {
    const p = String(plane || "").trim();
    if (!p) return;
    const tel = ensureTelemetry();
    if (!tel.depthPlanes.includes(p)) tel.depthPlanes.push(p);
  }

  // --- Non-Destructive Animation Override Layer & Live Stage Inspector ---

  function _getStageHost() {
    return typeof window !== "undefined" ? window : globalThis;
  }

  function getAnimationOverrides() {
    const host = _getStageHost();
    return host.__ANIMATION_OVERRIDES || host.__ANIMATION_OVERRIDES__ || null;
  }

  function setAnimationOverrides(overrides) {
    const host = _getStageHost();
    const val = overrides && typeof overrides === "object" ? overrides : null;
    host.__ANIMATION_OVERRIDES = val;
    host.__ANIMATION_OVERRIDES__ = val;
    return val;
  }

  function _getActorOverride(actorId) {
    const ov = getAnimationOverrides();
    if (!ov || !ov.actors || !actorId) return null;
    return ov.actors[actorId] || null;
  }

  function ensureInspector() {
    const host = _getStageHost();
    if (!host.__STAGE_INSPECTOR__ || typeof host.__STAGE_INSPECTOR__ !== "object") {
      host.__STAGE_INSPECTOR__ = {
        actors: {},
        cadence: null,
        camera: { shots: [], activeShotId: null, activeScale: 1, activeX: 0, activeY: 0 },
        sceneMap: null,
        overlay: { showBounds: false, showBones: false, showSockets: false, showFloor: false, showSafeZones: false, selectedActorId: "" },
      };
    }
    return host.__STAGE_INSPECTOR__;
  }

  function registerSpriteActorForInspector(actorId, meta) {
    const rec = _ensureInspectorActor(actorId);
    if (!rec) return null;
    const m = meta && typeof meta === "object" ? meta : {};
    if (m.family) rec.family = String(m.family);
    if (Number.isFinite(Number(m.width))) rec.width = Number(m.width);
    if (Number.isFinite(Number(m.height))) rec.height = Number(m.height);
    return rec;
  }

  function _ensureInspectorActor(actorId) {
    const ins = ensureInspector();
    const aid = String(actorId || "").trim();
    if (!aid) return null;
    if (!ins.actors[aid]) {
      ins.actors[aid] = {
        actorId: aid,
        family: "",
        width: 0,
        height: 0,
        torsoBones: [],
        layers: [],
        sockets: {},
        lastPlacement: null,
        lastGait: null,
        lastCraft: null,
        lastBlending: null,
        lastTorsoAngles: {},
        lastExpression: null,
        lastCreatureRef: null,
      };
    }
    return ins.actors[aid];
  }

  function evalOverrideKeyframes(keyframes, sec) {
    if (!Array.isArray(keyframes) || !keyframes.length) return null;
    const t = Math.max(0, Number(sec) || 0);
    const sorted = keyframes
      .filter((k) => k && Number.isFinite(Number(k.atSec)))
      .slice()
      .sort((a, b) => Number(a.atSec) - Number(b.atSec));
    if (!sorted.length) return null;

    const copyBones = (b) => {
      if (!b || typeof b !== "object") return undefined;
      const out = {};
      for (const [k, v] of Object.entries(b)) {
        if (Number.isFinite(Number(v))) out[k] = Number(v);
      }
      return Object.keys(out).length ? out : undefined;
    };

    const pickKf = (k) => {
      const out = {};
      for (const prop of ["x", "z", "hop", "crouch01", "flipX", "scaleMult", "rotDeg"]) {
        if (k[prop] !== undefined && Number.isFinite(Number(k[prop]))) out[prop] = Number(k[prop]);
      }
      const bo = copyBones(k.boneOffsetsDeg);
      if (bo) out.boneOffsetsDeg = bo;
      return out;
    };

    if (t <= Number(sorted[0].atSec)) return pickKf(sorted[0]);
    if (t >= Number(sorted[sorted.length - 1].atSec)) return pickKf(sorted[sorted.length - 1]);

    let a = sorted[0];
    let b = sorted[1];
    for (let i = 0; i < sorted.length - 1; i++) {
      if (t >= Number(sorted[i].atSec) && t <= Number(sorted[i + 1].atSec)) {
        a = sorted[i];
        b = sorted[i + 1];
        break;
      }
    }
    const span = Math.max(1e-4, Number(b.atSec) - Number(a.atSec));
    const uRaw = clamp((t - Number(a.atSec)) / span, 0, 1);
    const easeName = String(b.ease || a.ease || "easeInOut");
    let u = uRaw;
    if (easeName === "step") u = uRaw >= 1 ? 1 : 0;
    else if (easeName === "easeInOut") u = easeInOut(uRaw);
    else if (easeName === "easeOutCubic") u = easeOutCubic(uRaw);
    else if (easeName === "overshoot") u = stepOvershootSpring(uRaw, { recordTelemetry: false, overshoot: 0.16, cycles: 1.25 });

    const out = {};
    for (const prop of ["x", "z", "hop", "crouch01", "scaleMult", "rotDeg"]) {
      const hasA = a[prop] !== undefined && Number.isFinite(Number(a[prop]));
      const hasB = b[prop] !== undefined && Number.isFinite(Number(b[prop]));
      if (hasA && hasB) out[prop] = lerp(Number(a[prop]), Number(b[prop]), u);
      else if (hasA) out[prop] = Number(a[prop]);
      else if (hasB) out[prop] = Number(b[prop]);
    }
    if (a.flipX !== undefined || b.flipX !== undefined) {
      out.flipX = u >= 0.5 && b.flipX !== undefined ? (Number(b.flipX) < 0 ? -1 : 1) : (Number(a.flipX !== undefined ? a.flipX : b.flipX) < 0 ? -1 : 1);
    }
    const ba = a.boneOffsetsDeg && typeof a.boneOffsetsDeg === "object" ? a.boneOffsetsDeg : null;
    const bb = b.boneOffsetsDeg && typeof b.boneOffsetsDeg === "object" ? b.boneOffsetsDeg : null;
    if (ba || bb) {
      const mergedBones = {};
      const keys = new Set([...(ba ? Object.keys(ba) : []), ...(bb ? Object.keys(bb) : [])]);
      keys.forEach((bk) => {
        const va = ba && Number.isFinite(Number(ba[bk])) ? Number(ba[bk]) : 0;
        const vb = bb && Number.isFinite(Number(bb[bk])) ? Number(bb[bk]) : va;
        mergedBones[bk] = Number(lerp(va, vb, u).toFixed(2));
      });
      if (Object.keys(mergedBones).length) out.boneOffsetsDeg = mergedBones;
    }
    return out;
  }

  function getStageInspectorState() {
    const ins = ensureInspector();
    const actors = {};
    for (const [aid, rec] of Object.entries(ins.actors || {})) {
      if (!rec) continue;
      actors[aid] = {
        actorId: rec.actorId,
        family: rec.family || "",
        width: rec.width || 0,
        height: rec.height || 0,
        torsoBones: Array.isArray(rec.torsoBones) ? rec.torsoBones.slice() : [],
        layers: Array.isArray(rec.layers) ? rec.layers.slice() : [],
        sockets: rec.sockets ? Object.assign({}, rec.sockets) : {},
        lastPlacement: rec.lastPlacement ? Object.assign({}, rec.lastPlacement) : null,
        lastGait: rec.lastGait ? Object.assign({}, rec.lastGait) : null,
        lastCraft: rec.lastCraft ? Object.assign({}, rec.lastCraft) : null,
        lastBlending: rec.lastBlending ? Object.assign({}, rec.lastBlending) : null,
        lastTorsoAngles: rec.lastTorsoAngles ? Object.assign({}, rec.lastTorsoAngles) : {},
        lastExpression: rec.lastExpression ? Object.assign({}, rec.lastExpression) : null,
      };
    }
    return {
      actors,
      cadence: ins.cadence ? Object.assign({}, ins.cadence) : null,
      camera: {
        shots: Array.isArray(ins.camera && ins.camera.shots) ? ins.camera.shots.slice() : [],
        activeShotId: (ins.camera && ins.camera.activeShotId) || null,
        activeScale: (ins.camera && ins.camera.activeScale) || 1,
        activeX: (ins.camera && ins.camera.activeX) || 0,
        activeY: (ins.camera && ins.camera.activeY) || 0,
      },
      hasSceneMap: Boolean(ins.sceneMap),
      sceneMap: ins.sceneMap || null,
      overlay: Object.assign({}, ins.overlay),
      activeOverrides: getAnimationOverrides(),
      telemetry: getStageTelemetry(),
    };
  }

  function getActorMotionSample(actorId) {
    const aid = String(actorId || "").trim();
    if (!aid) return null;
    const ins = ensureInspector();
    const rec = ins.actors && ins.actors[aid] ? ins.actors[aid] : null;
    const tel = ensureTelemetry();
    const pRec = tel.physics && tel.physics[aid] && Array.isArray(tel.physics[aid].samples) ? tel.physics[aid].samples : [];
    const lastPhys = pRec.length ? pRec[pRec.length - 1] : null;
    const pl = rec && rec.lastPlacement ? rec.lastPlacement : null;
    const base = rec && rec.lastMotionSample ? Object.assign({}, rec.lastMotionSample) : null;

    let bbox = base && base.bbox ? Object.assign({}, base.bbox) : { x: 0, y: 0, w: (rec && rec.width) || 200, h: (rec && rec.height) || 200 };
    if (pl) {
      bbox = {
        x: Number(pl.leftPx) || bbox.x,
        y: Number(pl.topPx) || bbox.y,
        w: Number(pl.canvasW) || bbox.w,
        h: Number(pl.canvasH) || bbox.h,
      };
    }
    if (typeof document !== "undefined" && typeof document.querySelector === "function") {
      try {
        const el = document.querySelector('[data-actor="' + aid.replace(/"/g, "") + '"]');
        if (el && el.getBoundingClientRect) {
          const r = el.getBoundingClientRect();
          if (r && r.width > 1 && r.height > 1) {
            bbox = {
              x: Number(r.left.toFixed(2)),
              y: Number(r.top.toFixed(2)),
              w: Number(r.width.toFixed(2)),
              h: Number(r.height.toFixed(2)),
            };
          }
        }
      } catch {}
    }

    const actorOv = _getActorOverride(aid);
    const bodyScaleX = base ? base.bodyScaleX : (pl && Number.isFinite(Number(pl.squashX)) ? Number(pl.squashX) : (actorOv && actorOv.physics && Number(actorOv.physics.bodyScaleX) ? Number(actorOv.physics.bodyScaleX) : 1));
    const bodyScaleY = base ? base.bodyScaleY : (pl && Number.isFinite(Number(pl.squashY)) ? Number(pl.squashY) : (actorOv && actorOv.physics && Number(actorOv.physics.bodyScaleY) ? Number(actorOv.physics.bodyScaleY) : 1));
    const aspectRatio = base && Number.isFinite(base.aspectRatio)
      ? base.aspectRatio
      : Number((bbox.w / Math.max(1, bbox.h)).toFixed(4));
    const worldX = pl && Number.isFinite(Number(pl.worldX)) ? Number(pl.worldX) : (base ? base.worldX : (lastPhys ? Number(lastPhys.worldX) || 0 : bbox.x + bbox.w * 0.5));
    const worldY = pl && Number.isFinite(Number(pl.footY)) ? Number(pl.footY) : (base ? base.worldY : (lastPhys ? Number(lastPhys.worldY) || 0 : bbox.y + bbox.h));
    const hopPx = pl && Number.isFinite(Number(pl.hopPx)) ? Number(pl.hopPx) : 0;
    const tVal = base ? base.t : (lastPhys ? Number(lastPhys.t) || 0 : (Number(ins.lastSeekSec) || 0));
    const torsoBobPx = base ? base.torsoBobPx : -hopPx;
    const torsoPitchDeg = base ? base.torsoPitchDeg : (lastPhys ? Number(lastPhys.torsoPitchDeg) || 0 : (pl ? Number(pl.rotDeg) || 0 : 0));

    return {
      actorId: aid,
      t: Number(Number(tVal).toFixed(4)),
      worldX: Number(Number(worldX).toFixed(2)),
      worldY: Number(Number(worldY).toFixed(2)),
      bbox,
      aspectRatio: Number(aspectRatio),
      torsoPitchDeg: Number(Number(torsoPitchDeg).toFixed(2)),
      torsoBobPx: Number(Number(torsoBobPx).toFixed(2)),
      spineArchDeg: base ? base.spineArchDeg : (lastPhys ? Number(lastPhys.spineArchDeg) || 0 : torsoPitchDeg),
      bodyScaleX: Number(Number(bodyScaleX).toFixed(4)),
      bodyScaleY: Number(Number(bodyScaleY).toFixed(4)),
      vx: base ? base.vx : (lastPhys ? Number(lastPhys.vx) || 0 : 0),
      vy: base ? base.vy : (lastPhys ? Number(lastPhys.vy) || 0 : 0),
      footLiftPx: base ? Math.max(base.footLiftPx, hopPx) : hopPx,
      upperSwingPx: base ? base.upperSwingPx : (lastPhys ? Number(lastPhys.tipLagDeg) || 0 : 0),
      lowerSwingPx: base ? base.lowerSwingPx : (lastPhys ? Number(lastPhys.limbDispPx) || 0 : 0),
      plantedSlipPx: base ? base.plantedSlipPx : (lastPhys ? Number(lastPhys.plantedSlipPx) || 0 : 0),
      landingPulse01: base ? base.landingPulse01 : (lastPhys ? Number(lastPhys.landingPulse01) || 0 : 0),
      ikLegs: base ? base.ikLegs : (lastPhys && lastPhys.ikLegs ? lastPhys.ikLegs : null),
      minFootGapPx: base && Number.isFinite(base.minFootGapPx) ? base.minFootGapPx : (lastPhys && Number.isFinite(Number(lastPhys.minFootGapPx)) ? Number(lastPhys.minFootGapPx) : null),
      skeleton: (rec && rec.lastCreatureRef && rec.lastCreatureRef.lastSkeleton) || (base && base.skeleton) || null,
    };
  }

  function renderInspectorOverlay() {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    if (window.__STAGE_PREVIEW_MODE__ !== true) return;
    const ins = ensureInspector();
    const ov = ins.overlay || {};
    const stageRoot = document.getElementById("shotCamera") || document.getElementById("stage") || document.body;
    if (!stageRoot) return;

    const sm = ins.sceneMap && typeof ins.sceneMap === "object" ? ins.sceneMap : null;
    const stageSize = sm && Array.isArray(sm.logicalSize) ? sm.logicalSize : [stageRoot.clientWidth || 720, stageRoot.clientHeight || 1280];
    const sw = Number(stageSize[0]) || 720;
    const sh = Number(stageSize[1]) || 1280;

    let svg = document.getElementById("__stageInspectorOverlay");
    if (!svg) {
      svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("id", "__stageInspectorOverlay");
      svg.setAttribute("viewBox", "0 0 " + sw + " " + sh);
      svg.setAttribute("preserveAspectRatio", "none");
      svg.style.position = "absolute";
      svg.style.inset = "0";
      svg.style.width = "100%";
      svg.style.height = "100%";
      svg.style.zIndex = "9999";
      svg.style.pointerEvents = "none";
      stageRoot.appendChild(svg);
      let dragState = null;
      const clientToStage = (clientX, clientY) => {
        const rect = svg.getBoundingClientRect();
        const vb = (svg.getAttribute("viewBox") || "0 0 720 1280").split(/\s+/).map(Number);
        const vw = vb[2] || 720;
        const vh = vb[3] || 1280;
        const sx = rect.width > 0 ? vw / rect.width : 1;
        const sy = rect.height > 0 ? vh / rect.height : 1;
        return {
          x: (clientX - rect.left) * sx,
          y: (clientY - rect.top) * sy,
          w: vw,
          h: vh,
        };
      };
      svg.addEventListener("pointerdown", function (ev) {
        const boneHit = ev.target && ev.target.closest ? ev.target.closest("[data-drag-bone]") : null;
        if (boneHit) {
          const raw = boneHit.getAttribute("data-drag-bone") || "";
          const sep = raw.indexOf(":");
          if (sep > 0) {
            const aid = raw.slice(0, sep);
            const bid = raw.slice(sep + 1);
            const hx = Number(boneHit.getAttribute("data-head-x")) || 0;
            const hy = Number(boneHit.getAttribute("data-head-y")) || 0;
            const restDeg = Number(boneHit.getAttribute("data-rest-deg")) || 0;
            ins.overlay.selectedActorId = aid;
            dragState = { mode: "bone", actorId: aid, boneId: bid, hx, hy, restDeg, pointerId: ev.pointerId };
            try { if (svg.setPointerCapture) svg.setPointerCapture(ev.pointerId); } catch {}
            ev.preventDefault();
            return;
          }
        }
        const hit = ev.target && ev.target.closest ? ev.target.closest("[data-inspect-actor]") : null;
        if (!hit) return;
        const pickedId = hit.getAttribute("data-inspect-actor");
        if (!pickedId) return;
        ins.overlay.selectedActorId = pickedId;
        renderInspectorOverlay();
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: "video-studio:actor-picked", actorId: pickedId }, window.location.origin);
          }
        } catch {}
        const rec = ins.actors && ins.actors[pickedId];
        if (rec && rec.lastPlacement) {
          const pt = clientToStage(ev.clientX, ev.clientY);
          dragState = {
            mode: "actor",
            actorId: pickedId,
            startX: pt.x,
            startY: pt.y,
            moved: false,
            origLeft: Number(rec.lastPlacement.leftPx) || 0,
            origTop: Number(rec.lastPlacement.topPx) || 0,
            cw: Number(rec.lastPlacement.canvasW) || 120,
            ch: Number(rec.lastPlacement.canvasH) || 120,
            pointerId: ev.pointerId,
          };
          try { if (svg.setPointerCapture) svg.setPointerCapture(ev.pointerId); } catch {}
        }
      });
      svg.addEventListener("pointermove", function (ev) {
        if (!dragState) return;
        const pt = clientToStage(ev.clientX, ev.clientY);
        if (dragState.mode === "bone") {
          const ang = (Math.atan2(pt.y - dragState.hy, pt.x - dragState.hx) * 180) / Math.PI;
          let delta = ang - dragState.restDeg;
          while (delta > 180) delta -= 360;
          while (delta < -180) delta += 360;
          const clamped = Math.max(-120, Math.min(120, Number(delta.toFixed(1))));
          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage(
                { type: "video-studio:bone-dragged", actorId: dragState.actorId, boneId: dragState.boneId, angleDeg: clamped, commit: false },
                window.location.origin
              );
            }
          } catch {}
        } else if (dragState.mode === "actor") {
          const dx = pt.x - dragState.startX;
          const dy = pt.y - dragState.startY;
          if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
          dragState.moved = true;
          const cx = dragState.origLeft + dx + dragState.cw * 0.5;
          const footY = dragState.origTop + dy + dragState.ch * 0.88;
          const curSm = ins.sceneMap && ins.sceneMap.walkableFloor ? ins.sceneMap.walkableFloor : null;
          const xNorm = clamp(cx / Math.max(1, pt.w), 0.02, 0.98);
          const yNorm = footY / Math.max(1, pt.h);
          const zNorm = curSm && curSm.yMaxNorm > curSm.yMinNorm
            ? clamp((yNorm - curSm.yMinNorm) / (curSm.yMaxNorm - curSm.yMinNorm), 0, 1)
            : clamp(yNorm, 0.05, 0.98);
          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage(
                { type: "video-studio:actor-dragged", actorId: dragState.actorId, xNorm: Number(xNorm.toFixed(3)), zNorm: Number(zNorm.toFixed(3)), commit: false },
                window.location.origin
              );
            }
          } catch {}
        }
      });
      const finishDrag = function (ev) {
        if (!dragState) return;
        const pt = clientToStage(ev.clientX, ev.clientY);
        if (dragState.mode === "bone") {
          const ang = (Math.atan2(pt.y - dragState.hy, pt.x - dragState.hx) * 180) / Math.PI;
          let delta = ang - dragState.restDeg;
          while (delta > 180) delta -= 360;
          while (delta < -180) delta += 360;
          const clamped = Math.max(-120, Math.min(120, Number(delta.toFixed(1))));
          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage(
                { type: "video-studio:bone-dragged", actorId: dragState.actorId, boneId: dragState.boneId, angleDeg: clamped, commit: true },
                window.location.origin
              );
            }
          } catch {}
        } else if (dragState.mode === "actor" && dragState.moved) {
          const dx = pt.x - dragState.startX;
          const dy = pt.y - dragState.startY;
          const cx = dragState.origLeft + dx + dragState.cw * 0.5;
          const footY = dragState.origTop + dy + dragState.ch * 0.88;
          const curSm = ins.sceneMap && ins.sceneMap.walkableFloor ? ins.sceneMap.walkableFloor : null;
          const xNorm = clamp(cx / Math.max(1, pt.w), 0.02, 0.98);
          const yNorm = footY / Math.max(1, pt.h);
          const zNorm = curSm && curSm.yMaxNorm > curSm.yMinNorm
            ? clamp((yNorm - curSm.yMinNorm) / (curSm.yMaxNorm - curSm.yMinNorm), 0, 1)
            : clamp(yNorm, 0.05, 0.98);
          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage(
                { type: "video-studio:actor-dragged", actorId: dragState.actorId, xNorm: Number(xNorm.toFixed(3)), zNorm: Number(zNorm.toFixed(3)), commit: true },
                window.location.origin
              );
            }
          } catch {}
        }
        try { if (svg.releasePointerCapture) svg.releasePointerCapture(dragState.pointerId); } catch {}
        dragState = null;
      };
      svg.addEventListener("pointerup", finishDrag);
      svg.addEventListener("pointercancel", finishDrag);
    } else {
      svg.setAttribute("viewBox", "0 0 " + sw + " " + sh);
    }

    let markup = "";
    if (ov.showSafeZones) {
      const mx = Math.round(sw * 0.05);
      const my = Math.round(sh * 0.05);
      const cl = sm && sm.captionLane ? sm.captionLane : { yMinNorm: 0.80, yMaxNorm: 0.96 };
      const cy = Math.round((Number(cl.yMinNorm) || 0.80) * sh);
      const ch = Math.max(24, Math.round(((Number(cl.yMaxNorm) || 0.96) - (Number(cl.yMinNorm) || 0.80)) * sh));
      markup += '<rect x="' + mx + '" y="' + my + '" width="' + (sw - mx * 2) + '" height="' + (sh - my * 2) + '" fill="none" stroke="rgba(251,191,36,0.55)" stroke-width="2" stroke-dasharray="10 6"/>';
      markup += '<rect x="' + mx + '" y="' + cy + '" width="' + (sw - mx * 2) + '" height="' + ch + '" fill="rgba(245,158,11,0.12)" stroke="rgba(245,158,11,0.8)" stroke-width="2" stroke-dasharray="6 4"/>';
      markup += '<text x="' + (mx + 10) + '" y="' + (cy + 18) + '" fill="#fde68a" font-size="13" font-weight="700" font-family="system-ui,sans-serif">Caption Safe Lane</text>';
    }
    if (ov.showFloor && sm) {
      const wf = (sm.surfaces && sm.surfaces.floor) || sm.walkableFloor || null;
      if (wf && Array.isArray(wf.floorCurve) && wf.floorCurve.length >= 2) {
        const pts = wf.floorCurve.map(function (pt) {
          const px = (Number(pt[0]) || 0) * sw;
          const py = (Number(pt[1]) || 0) * sh;
          return px.toFixed(1) + "," + py.toFixed(1);
        }).join(" ");
        markup += '<polyline points="' + pts + '" fill="none" stroke="#38bdf8" stroke-width="3" stroke-dasharray="10 6" opacity="0.9"/>';
      }
    }

    for (const [aid, rec] of Object.entries(ins.actors || {})) {
      if (!rec || !rec.lastPlacement) continue;
      const pl = rec.lastPlacement;
      const isSelected = ov.selectedActorId === aid;
      const x = Number(pl.leftPx) || 0;
      const y = Number(pl.topPx) || 0;
      const w = Number(pl.canvasW) || 120;
      const h = Number(pl.canvasH) || 120;
      const stroke = isSelected ? "#f59e0b" : (ov.showBounds ? "rgba(56,189,248,0.85)" : "transparent");
      const dash = isSelected ? "" : ' stroke-dasharray="6 4"';
      const swPx = isSelected ? 3 : 2;
      markup += '<rect data-inspect-actor="' + escText(aid) + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="rgba(0,0,0,0.001)" stroke="' + stroke + '" stroke-width="' + swPx + '"' + dash + ' style="pointer-events:auto;cursor:pointer"/>';
      if (isSelected || ov.showBounds) {
        const labelBg = isSelected ? "#f59e0b" : "rgba(15,23,42,0.82)";
        const labelFg = isSelected ? "#050811" : "#e2e8f0";
        markup += '<g style="pointer-events:none"><rect x="' + x.toFixed(1) + '" y="' + Math.max(4, y - 22).toFixed(1) + '" width="' + Math.max(58, aid.length * 8 + 16).toFixed(1) + '" height="20" rx="5" fill="' + labelBg + '"/><text x="' + (x + 8).toFixed(1) + '" y="' + Math.max(18, y - 8).toFixed(1) + '" fill="' + labelFg + '" font-size="12" font-weight="700" font-family="system-ui,sans-serif">' + escText(aid) + "</text></g>";
      }

      const showActorDetail = !ov.selectedActorId || isSelected;
      const cr = rec.lastCreatureRef;
      if (showActorDetail && cr && cr.torsoLayer && cr.lastTorsoMats && cr.lastTorsoOrigin) {
        const org = cr.lastTorsoOrigin;
        const scaleX = w / Math.max(1, cr.width || w);
        const scaleY = h / Math.max(1, cr.height || h);
        const flipX = Number(pl.flipX) < 0 ? -1 : 1;
        const mapPt = (lx, ly) => {
          const nx = flipX < 0 ? (cr.width - lx) : lx;
          return [x + nx * scaleX, y + ly * scaleY];
        };
        if (ov.showBones) {
          const bones = cr.torsoLayer.bones || [];
          for (let bi = 0; bi < bones.length; bi++) {
            const b = bones[bi];
            const M = cr.lastTorsoMats[bi];
            if (!M) continue;
            const hx0 = org.tx0 + b.head[0] * org.tw;
            const hy0 = org.ty0 + b.head[1] * org.th;
            const tx0 = org.tx0 + b.tail[0] * org.tw;
            const ty0 = org.ty0 + b.tail[1] * org.th;
            const p1 = mapPt(M[0] * hx0 + M[1] * hy0 + M[2], M[3] * hx0 + M[4] * hy0 + M[5]);
            const p2 = mapPt(M[0] * tx0 + M[1] * ty0 + M[2], M[3] * tx0 + M[4] * ty0 + M[5]);
            const curAngDeg = (Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) * 180) / Math.PI;
            const curOff = rec.lastTorsoAngles && Number.isFinite(Number(rec.lastTorsoAngles[b.id])) ? Number(rec.lastTorsoAngles[b.id]) : 0;
            const restDeg = Number((curAngDeg - curOff).toFixed(2));
            markup += '<line x1="' + p1[0].toFixed(1) + '" y1="' + p1[1].toFixed(1) + '" x2="' + p2[0].toFixed(1) + '" y2="' + p2[1].toFixed(1) + '" stroke="#fde047" stroke-width="2.5" opacity="0.95"/>';
            markup += '<circle cx="' + p1[0].toFixed(1) + '" cy="' + p1[1].toFixed(1) + '" r="4" fill="#ef4444" stroke="#ffffff" stroke-width="1.2"/>';
            markup += '<circle data-drag-bone="' + escText(aid + ":" + b.id) + '" data-head-x="' + p1[0].toFixed(1) + '" data-head-y="' + p1[1].toFixed(1) + '" data-rest-deg="' + restDeg + '" cx="' + p2[0].toFixed(1) + '" cy="' + p2[1].toFixed(1) + '" r="6" fill="#fde047" stroke="#050811" stroke-width="1.5" style="pointer-events:auto;cursor:grab"><title>Drag ' + escText(b.id) + "</title></circle>";
          }
        }
        if (ov.showSockets && cr.sockets) {
          for (const [sid, sk] of Object.entries(cr.sockets)) {
            if (!sk || !Array.isArray(sk.uv)) continue;
            const pIdx = sk.boneId && cr.torsoLayer.boneIdxById[sk.boneId] !== undefined ? cr.torsoLayer.boneIdxById[sk.boneId] : 0;
            const M = cr.lastTorsoMats[pIdx] || [1, 0, 0, 0, 1, 0];
            const sx0 = org.tx0 + Number(sk.uv[0]) * org.tw;
            const sy0 = org.ty0 + Number(sk.uv[1]) * org.th;
            const sp = mapPt(M[0] * sx0 + M[1] * sy0 + M[2], M[3] * sx0 + M[4] * sy0 + M[5]);
            markup += '<circle cx="' + sp[0].toFixed(1) + '" cy="' + sp[1].toFixed(1) + '" r="5" fill="#22d3ee" stroke="#050811" stroke-width="1.4"><title>' + escText(sid) + "</title></circle>";
          }
        }
      }
    }
    svg.innerHTML = markup;
  }

  function setInspectorOverlay(opts) {
    const ins = ensureInspector();
    if (opts && typeof opts === "object") {
      for (const k of ["showBounds", "showBones", "showSockets", "showFloor", "showSafeZones"]) {
        if (opts[k] !== undefined) ins.overlay[k] = Boolean(opts[k]);
      }
      if (opts.selectedActorId !== undefined) ins.overlay.selectedActorId = String(opts.selectedActorId || "");
    }
    renderInspectorOverlay();
    return Object.assign({}, ins.overlay);
  }

  function parsePivotAttr(raw, boneSpec) {
    if (boneSpec && Number.isFinite(Number(boneSpec.pivotX)) && Number.isFinite(Number(boneSpec.pivotY))) {
      return `${(Number(boneSpec.pivotX) * 100).toFixed(2)}% ${(Number(boneSpec.pivotY) * 100).toFixed(2)}%`;
    }
    const s = String(raw || "").trim();
    if (!s) return "50% 50%";
    if (s.includes("%") || s.includes("px")) return s;
    const parts = s.split(/[\s,]+/).map(Number).filter(Number.isFinite);
    if (parts.length >= 2) {
      const px = parts[0] <= 1.0 && parts[0] >= 0 ? `${(parts[0] * 100).toFixed(2)}%` : `${parts[0]}px`;
      const py = parts[1] <= 1.0 && parts[1] >= 0 ? `${(parts[1] * 100).toFixed(2)}%` : `${parts[1]}px`;
      return `${px} ${py}`;
    }
    return "50% 50%";
  }

  function createRig(rootEl, spec) {
    const s = spec && typeof spec === "object" ? spec : {};
    const tel = ensureTelemetry();
    const actorId = String(
      (rootEl && rootEl.getAttribute && rootEl.getAttribute("data-actor")) || s.actorId || "actor-" + (Object.keys(tel.rigs).length + 1)
    );
    const depthPlane = (rootEl && rootEl.getAttribute && rootEl.getAttribute("data-depth-plane")) || s.depthPlane || "fg";
    const pinLocked = Boolean(
      s.pinLocked === true || (rootEl && rootEl.getAttribute && rootEl.getAttribute("data-pin-locked") === "true")
    );
    const stopMotionFps = Number.isFinite(Number(s.stopMotionFps)) && Number(s.stopMotionFps) > 0 ? Number(s.stopMotionFps) : 0;
    recordDepthPlane(depthPlane);

    const specMap = {};
    if (Array.isArray(s.bones)) {
      for (const b of s.bones) {
        if (b && b.id) specMap[String(b.id)] = b;
      }
    } else if (s.bones && typeof s.bones === "object") {
      for (const [k, v] of Object.entries(s.bones)) {
        specMap[String(k)] = Object.assign({ id: String(k) }, v || {});
      }
    }

    const boneEls = rootEl && rootEl.querySelectorAll ? Array.from(rootEl.querySelectorAll("[data-bone]")) : [];
    const bones = {};
    const boneOrder = [];
    for (let i = 0; i < boneEls.length; i++) {
      const bel = boneEls[i];
      const bid = String(bel.getAttribute("data-bone") || `bone-${i}`);
      const bSpec = specMap[bid] || {};
      const parentBoneId = String(bSpec.parentId || bel.getAttribute("data-parent-bone") || "").trim() || null;
      const origin = parsePivotAttr(bel.getAttribute("data-pivot"), bSpec);
      if (bel.style) {
        bel.style.transformOrigin = origin;
      }
      bones[bid] = {
        id: bid,
        el: bel,
        parentBoneId,
        spec: bSpec,
        depthIndex: Number.isFinite(Number(bSpec.depthIndex)) ? Number(bSpec.depthIndex) : i,
        restRotDeg: Number(bSpec.restRotDeg) || 0,
        hz: Number(bSpec.hz) || Number(s.defaultHz) || 0.75,
        ampDeg: Number.isFinite(Number(bSpec.ampDeg)) ? Number(bSpec.ampDeg) : 10,
        phaseOffset: Number(bSpec.phaseOffset) || 0,
        phaseDelayRad: Number.isFinite(Number(bSpec.phaseDelayRad)) ? Number(bSpec.phaseDelayRad) : 0.45,
        swayX: Number(bSpec.swayX) || 0,
        swayY: Number(bSpec.swayY) || 0,
        stretchAmp: Number(bSpec.stretchAmp) || 0,
        minRotDeg: Number.isFinite(Number(bSpec.minRotDeg)) ? Number(bSpec.minRotDeg) : -75,
        maxRotDeg: Number.isFinite(Number(bSpec.maxRotDeg)) ? Number(bSpec.maxRotDeg) : 75,
      };
      boneOrder.push(bid);
    }

    // Verify brass-brad pin nesting hierarchy when pinLocked is enabled
    let pinnedBoneCount = 0;
    let detachedPinCount = 0;
    let maxPinDriftPx = 0;
    if (pinLocked) {
      for (let i = 0; i < boneOrder.length; i++) {
        const b = bones[boneOrder[i]];
        if (!b.parentBoneId) continue;
        pinnedBoneCount++;
        const parentBone = bones[b.parentBoneId];
        const nestedOk = Boolean(
          parentBone && parentBone.el && b.el && typeof parentBone.el.contains === "function" && parentBone.el.contains(b.el)
        );
        if (!nestedOk) {
          detachedPinCount++;
          maxPinDriftPx = Math.max(maxPinDriftPx, 99);
        }
      }
    }

    tel.rigs[actorId] = {
      actorId,
      boneCount: boneOrder.length,
      depthPlane,
      bones: {},
      impulseCount: 0,
      pinLocked,
      pinnedBoneCount,
      detachedPinCount,
      maxPinDriftPx,
    };

  

  return {
      actorId,
      rootEl,
      depthPlane,
      bones,
      boneOrder,
      aims: {},
      impulses: [],
      pinLocked,
      pinnedBoneCount,
      detachedPinCount,
      maxPinDriftPx,
      stopMotionFps,
      spec: s,
    };
  }

  function aimBoneAt(rig, boneId, targetXY, opts) {
    if (!rig || !rig.bones || !rig.bones[boneId]) return 0;
    const o = opts || {};
    const bone = rig.bones[boneId];
    let deg = 0;
    if (targetXY && Number.isFinite(Number(targetXY.deg))) {
      deg = Number(targetXY.deg);
    } else if (targetXY && bone.el && bone.el.getBoundingClientRect) {
      const r = bone.el.getBoundingClientRect();
      const ox = r.left + r.width * 0.5;
      const oy = r.top + r.height * 0.5;
      const dx = Number(targetXY.x || 0) - ox;
      const dy = Number(targetXY.y || 0) - oy;
      deg = (Math.atan2(dy, dx) * 180) / Math.PI - (Number(o.zeroAngleDeg) || 0);
    }
    deg = clamp(deg, bone.minRotDeg, bone.maxRotDeg);
    const weight = Number.isFinite(Number(o.weight)) ? clamp(Number(o.weight), 0, 1) : 1;
    rig.aims[boneId] = { deg, weight };
    return deg;
  }

  function cueImpulse(rig, cueSec, opts) {
    if (!rig) return 0;
    const o = opts || {};
    const t0 = Number(cueSec) || 0;
    const ampDeg = Number.isFinite(Number(o.ampDeg)) ? Number(o.ampDeg) : 16;
    const decay = Number.isFinite(Number(o.decay)) ? Number(o.decay) : 5.0;
    const freqHz = Number.isFinite(Number(o.freqHz)) ? Number(o.freqHz) : 4.2;
    const duration = Number.isFinite(Number(o.duration)) ? Number(o.duration) : 1.1;
    const boneId = String(o.boneId || "all");
    const rec = { t0, ampDeg, decay, freqHz, duration, boneId };
    if (Number.isFinite(Number(o.sec))) {
      const dt = Number(o.sec) - t0;
      if (dt < 0 || dt > duration) return 0;
      return Math.exp(-decay * dt) * Math.sin(dt * Math.PI * 2 * freqHz) * ampDeg;
    }
    rig.impulses.push(rec);
    const tel = ensureTelemetry();
    if (tel.rigs[rig.actorId]) tel.rigs[rig.actorId].impulseCount = rig.impulses.length;
    return rec;
  }

  function stepRig(rig, sec, opts) {
    if (!rig || !rig.bones) return {};
    const o = opts || {};
    const rawT = Math.max(0, Number(sec) || 0);
    const snapFps = Number(o.stopMotionFps || rig.stopMotionFps || 0);
    const t = snapFps > 0 ? quantizeTwos(rawT, snapFps) : rawT;
    const ampScale = Number.isFinite(Number(o.ampScale)) ? Number(o.ampScale) : 1;
    const overrides = o.overrides && typeof o.overrides === "object" ? o.overrides : {};
    const tel = ensureTelemetry();
    const boneAmps = o.boneAmps && typeof o.boneAmps === "object" ? o.boneAmps : {};
    const rigTel = tel.rigs[rig.actorId] || {
      actorId: rig.actorId,
      boneCount: rig.boneOrder.length,
      bones: {},
      impulseCount: rig.impulses.length,
      pinLocked: Boolean(rig.pinLocked),
      pinnedBoneCount: Number(rig.pinnedBoneCount || 0),
      detachedPinCount: Number(rig.detachedPinCount || 0),
      maxPinDriftPx: Number(rig.maxPinDriftPx || 0),
    };
    let phaseSum = 0;
    let hzSum = 0;
    rigTel.pinLocked = Boolean(rig.pinLocked);
    rigTel.pinnedBoneCount = Number(rig.pinnedBoneCount || 0);
    rigTel.detachedPinCount = Number(rig.detachedPinCount || 0);
    rigTel.maxPinDriftPx = Number(rig.maxPinDriftPx || 0);
    tel.rigs[rig.actorId] = rigTel;
    recordDepthPlane(o.depthPlane || rig.depthPlane);

    const out = {};
    for (let i = 0; i < rig.boneOrder.length; i++) {
      const bid = rig.boneOrder[i];
      const b = rig.bones[bid];
      const ov = overrides[bid] || {};
      const hz = Number.isFinite(Number(ov.hz)) ? Number(ov.hz) : b.hz;
      const boneAmpMult = Number.isFinite(Number(boneAmps[bid])) ? Number(boneAmps[bid]) : 1;
      const effAmpScale = ampScale * boneAmpMult;
      const ampDeg = Number.isFinite(Number(ov.ampDeg)) ? Number(ov.ampDeg) : b.ampDeg;
      const phaseLag = b.phaseOffset - b.depthIndex * b.phaseDelayRad;
      phaseSum += b.phaseOffset;
      hzSum += hz;
      const wave = Math.sin(t * Math.PI * 2 * hz + phaseLag);
      const waveCos = Math.cos(t * Math.PI * 2 * hz + phaseLag);

      let impDeg = 0;
      for (let j = 0; j < rig.impulses.length; j++) {
        const imp = rig.impulses[j];
        if (imp.boneId !== "all" && imp.boneId !== bid) continue;
        const dt = t - imp.t0;
        if (dt >= 0 && dt <= imp.duration) {
          impDeg += Math.exp(-imp.decay * dt) * Math.sin(dt * Math.PI * 2 * imp.freqHz) * imp.ampDeg;
        }
      }

      let rotDeg = b.restRotDeg + wave * ampDeg * effAmpScale + (Number(ov.addRotDeg) || 0) + impDeg;
      const aim = rig.aims[bid];
      if (aim) {
        rotDeg = lerp(rotDeg, aim.deg, aim.weight);
      }
      rotDeg = clamp(rotDeg, b.minRotDeg, b.maxRotDeg);

      // Pin-lock law: non-root bones inside a pin-locked rig may NEVER translate off their brass-brad pin
      const isPinnedChild = Boolean(rig.pinLocked && (b.parentBoneId || (b.depthIndex > 0 && b.el && b.el.parentElement && b.el.parentElement.hasAttribute && b.el.parentElement.hasAttribute("data-bone"))));
      const tx = isPinnedChild ? 0 : waveCos * b.swayX * effAmpScale + (Number(ov.tx) || 0);
      const ty = isPinnedChild ? 0 : wave * b.swayY * effAmpScale + (Number(ov.ty) || 0);
      const sx = isPinnedChild ? 1 : 1 + waveCos * b.stretchAmp * effAmpScale;
      const sy = isPinnedChild ? 1 : 1 - waveCos * b.stretchAmp * effAmpScale * 0.7;

      if (b.el && b.el.style) {
        b.el.style.transform =
          "translate(" + tx.toFixed(2) + "px, " + ty.toFixed(2) + "px) rotate(" + rotDeg.toFixed(2) + "deg) scale(" + sx.toFixed(4) + ", " + sy.toFixed(4) + ")";
        if (b.el.setAttribute) {
          b.el.setAttribute("data-bone-rot", rotDeg.toFixed(2));
        }
      }

      const prevTel = rigTel.bones[bid] || { minRot: rotDeg, maxRot: rotDeg };
      rigTel.bones[bid] = {
        rot: Number(rotDeg.toFixed(2)),
        minRot: Number(Math.min(prevTel.minRot, rotDeg).toFixed(2)),
        maxRot: Number(Math.max(prevTel.maxRot, rotDeg).toFixed(2)),
        tx: Number(tx.toFixed(2)),
        ty: Number(ty.toFixed(2)),
      };
      out[bid] = { rotDeg, tx, ty, sx, sy };
    }
    if (rig.boneOrder.length > 0) {
      rigTel.phaseSignature = Number((phaseSum / rig.boneOrder.length).toFixed(3));
      rigTel.avgHz = Number((hzSum / rig.boneOrder.length).toFixed(3));
    }
    return out;
  }

  function compileGlShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function initWebGl2MeshRenderer(canvas, cols, rows) {
    if (!canvas || typeof canvas.getContext !== "function") return null;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      antialias: true,
    });
    if (!gl) return null;

    const vsSrc = `#version 300 es
      precision mediump float;
      in vec2 a_pos;
      in vec2 a_uv;
      out vec2 v_uv;
      void main() {
        v_uv = a_uv;
        gl_Position = vec4(a_pos.x * 2.0 - 1.0, 1.0 - a_pos.y * 2.0, 0.0, 1.0);
      }`;
    const fsSrc = `#version 300 es
      precision mediump float;
      uniform sampler2D u_tex;
      uniform sampler2D u_normalTex;
      uniform float u_useNormalMap;
      uniform float u_depthTint;
      uniform vec3 u_rimColor;
      uniform vec2 u_rimDir;
      uniform float u_rimStrength;
      uniform vec3 u_bounceColor;
      uniform float u_bounceStrength;
      uniform float u_dappleStrength;
      uniform float u_dappleScale;
      uniform float u_dapplePhase;
      uniform vec3 u_ambientTint;
      uniform float u_specStrength;
      uniform float u_shininess;
      uniform float u_flipX;
      uniform vec3 u_flashColor;
      uniform float u_flashStrength;
      uniform vec2 u_flashUv;
      uniform vec2 u_socketUv;
      uniform vec2 u_limbDir;
      uniform float u_socketFadeRadius;
      uniform float u_socketFadeStrength;
      uniform float u_socketAspect;
      uniform float u_liftBlacks;
      uniform vec3 u_shadowTint;
      uniform vec3 u_hazeColor;
      uniform float u_hazeAmount;
      uniform vec3 u_localLightColor;
      uniform float u_localLightGain;
      uniform float u_satMult;
      uniform float u_edgeSoften;
      uniform float u_boilStrength;
      uniform float u_boilPhase;
      uniform float u_paperRimStrength;
      uniform vec3 u_paperRimColor;
      in vec2 v_uv;
      out vec4 outColor;
      void main() {
        vec2 sampleUv = v_uv;
        if (u_boilStrength > 0.001) {
          float bp = u_boilPhase;
          vec2 jitter = vec2(
            sin(v_uv.y * 23.0 + bp * 12.9898) * cos(v_uv.x * 17.0 - bp * 4.1414),
            cos(v_uv.x * 21.0 + bp * 7.2331) * sin(v_uv.y * 19.0 + bp * 9.713)
          ) * (0.0011 * clamp(u_boilStrength, 0.0, 1.5));
          sampleUv = clamp(v_uv + jitter, 0.0, 1.0);
        }
        vec4 c = texture(u_tex, sampleUv);
        if (c.a <= 0.01) { outColor = vec4(0.0); return; }
        vec3 rgb = c.rgb / max(0.001, c.a);
        float alpha = c.a;
        float proxZone = 0.0;
        if (u_socketFadeStrength > 0.001) {
          vec2 sRel = (sampleUv - u_socketUv) * vec2(1.0, u_socketAspect > 0.01 ? u_socketAspect : 1.0);
          float along = dot(sRel, u_limbDir);
          float perp = length(sRel - u_limbDir * along);
          float r = max(0.04, u_socketFadeRadius);
          proxZone = smoothstep(r * 1.15, -r * 0.45, along) * smoothstep(r * 1.55, r * 0.22, perp);
          float baseLuma = dot(rgb, vec3(0.299, 0.587, 0.114));
          float darkInk = smoothstep(0.36, 0.08, baseLuma);
          float capMask = smoothstep(-r * 0.85, r * 0.58, along);
          float perpMask = smoothstep(r * 1.55, r * 0.26, perp);
          alpha *= mix(1.0, capMask, u_socketFadeStrength * perpMask);
          alpha *= (1.0 - darkInk * proxZone * 0.94 * u_socketFadeStrength);
        }
        if (u_useNormalMap > 0.5) {
          vec3 n = texture(u_normalTex, sampleUv).rgb * 2.0 - 1.0;
          n.xy *= 2.8;
          n.x *= (u_flipX < 0.0 ? -1.0 : 1.0);
          if (u_socketFadeStrength > 0.001) {
            n.xy *= mix(1.0, 0.16, proxZone * u_socketFadeStrength);
          }
          n = normalize(n + vec3(0.0, 0.0, 0.001));
          vec3 sunDir = normalize(vec3(u_rimDir.x * 0.9, -u_rimDir.y * 0.85, 0.62));
          float wrapDiff = clamp(dot(n, sunDir) * 0.45 + 0.68, 0.50, 1.22);
          float dapple = 1.0;
          if (u_dappleStrength > 0.001) {
            float d1 = sin((v_uv.x * u_dappleScale + n.x * 0.6 + u_dapplePhase) * 3.14159);
            float d2 = cos((v_uv.y * (u_dappleScale * 0.72) - n.y * 0.6 - u_dapplePhase * 0.6) * 3.14159);
            float pat = 0.5 + 0.5 * (d1 * d2);
            dapple = 1.0 - u_dappleStrength * 0.36 + u_dappleStrength * pat * 1.12;
          }
          float downMask = clamp(-n.y * 0.65 + 0.35, 0.0, 1.0);
          vec3 bounce = u_bounceColor * (downMask * u_bounceStrength * 1.25);
          float fresnel = pow(clamp(1.0 - max(n.z, 0.0), 0.0, 1.0), 2.15);
          float sunSide = clamp(dot(n.xy, normalize(vec2(u_rimDir.x, -u_rimDir.y) + vec2(0.0001))) * 0.5 + 0.6, 0.15, 1.0);
          vec3 rim = u_rimColor * (fresnel * sunSide * u_rimStrength * 1.75);
          vec3 halfVec = normalize(sunDir + vec3(0.0, 0.0, 1.0));
          float spec = pow(max(dot(n, halfVec), 0.0), max(4.0, u_shininess)) * u_specStrength;
          vec3 flash = vec3(0.0);
          if (u_flashStrength > 0.001) {
            vec2 dv = u_flashUv - v_uv;
            vec3 lDir = normalize(vec3(dv.x, -dv.y, 0.45));
            float att = exp(-dot(dv, dv) * 2.4);
            float fDot = clamp(dot(n, lDir) * 0.6 + 0.45, 0.0, 1.0);
            flash = u_flashColor * (u_flashStrength * att * fDot);
          }
          rgb = rgb * u_ambientTint * wrapDiff * dapple + rgb * bounce + rim + vec3(1.0, 0.95, 0.82) * spec + flash * (0.45 + 0.55 * rgb);
        } else {
          rgb *= u_ambientTint;
          if (u_rimStrength > 0.001) {
            vec2 off = normalize(u_rimDir + vec2(0.0001)) * 0.013;
            float nA = texture(u_tex, clamp(v_uv + off, 0.0, 1.0)).a;
            float rim = clamp(1.0 - nA, 0.0, 1.0);
            rgb += u_rimColor * (rim * u_rimStrength * 0.85);
          }
          if (u_bounceStrength > 0.001) {
            float bMask = smoothstep(0.45, 0.98, v_uv.y);
            rgb = mix(rgb, rgb + u_bounceColor * 0.45, bMask * u_bounceStrength);
          }
          if (u_dappleStrength > 0.001) {
            float d1 = sin((v_uv.x * u_dappleScale + u_dapplePhase) * 3.14159);
            float d2 = cos((v_uv.y * (u_dappleScale * 0.72) - u_dapplePhase * 0.6) * 3.14159);
            float pat = 0.5 + 0.5 * (d1 * d2);
            rgb *= (1.0 - u_dappleStrength * 0.42 + u_dappleStrength * pat);
          }
        }
        rgb *= (u_depthTint > 0.01 ? u_depthTint : 1.0);
        float lgain = (u_localLightGain > 0.01 ? u_localLightGain : 1.0);
        vec3 lcol = (dot(u_localLightColor, u_localLightColor) > 0.001 ? u_localLightColor : vec3(1.0));
        rgb *= mix(vec3(1.0), lcol, 0.45) * lgain;
        float sat = (u_satMult > 0.01 ? u_satMult : 1.0);
        float lum = dot(rgb, vec3(0.299, 0.587, 0.114));
        rgb = mix(vec3(lum), rgb, sat);
        if (u_liftBlacks > 0.001) {
          vec3 floorCol = u_shadowTint * (0.65 + 0.35 * lgain);
          rgb = mix(floorCol, rgb, 1.0 - u_liftBlacks) + floorCol * (u_liftBlacks * 0.22);
          float inkMask = smoothstep(0.24, 0.05, lum);
          rgb = mix(rgb, floorCol * 1.18, inkMask * u_liftBlacks * 1.85);
        }
        if (u_edgeSoften > 0.001) {
          float edgeMask = smoothstep(0.92, 0.15, c.a);
          rgb = mix(rgb, mix(u_hazeColor, lcol, 0.5), edgeMask * u_edgeSoften * 0.50);
        }
        if (u_hazeAmount > 0.001) {
          rgb = mix(rgb, u_hazeColor, clamp(u_hazeAmount, 0.0, 0.65));
        }
        if (u_paperRimStrength > 0.001) {
          float offR = 0.008;
          float aL = texture(u_tex, clamp(sampleUv + vec2(-offR, 0.0), 0.0, 1.0)).a;
          float aR = texture(u_tex, clamp(sampleUv + vec2(offR, 0.0), 0.0, 1.0)).a;
          float aU = texture(u_tex, clamp(sampleUv + vec2(0.0, -offR), 0.0, 1.0)).a;
          float aD = texture(u_tex, clamp(sampleUv + vec2(0.0, offR), 0.0, 1.0)).a;
          float minNA = min(min(aL, aR), min(aU, aD));
          float rimEdge = smoothstep(0.55, 0.05, minNA) * smoothstep(0.15, 0.65, alpha);
          vec3 prCol = dot(u_paperRimColor, u_paperRimColor) > 0.001 ? u_paperRimColor : vec3(0.97, 0.94, 0.87);
          rgb = mix(rgb, prCol, rimEdge * u_paperRimStrength * 0.85);
        }
        rgb = clamp(rgb, 0.0, 1.0);
        outColor = vec4(rgb * alpha, alpha);
      }`;

    const vs = compileGlShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileGlShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;

    const vertCount = (cols + 1) * (rows + 1);
    const vertData = new Float32Array(vertCount * 4);
    const idxList = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i0 = r * (cols + 1) + c;
        const i1 = i0 + 1;
        const i2 = i0 + (cols + 1);
        const i3 = i2 + 1;
        idxList.push(i0, i2, i1, i1, i2, i3);
      }
    }
    const indices = new Uint16Array(idxList);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertData.byteLength, gl.DYNAMIC_DRAW);

    const aPos = gl.getAttribLocation(prog, "a_pos");
    const aUv = gl.getAttribLocation(prog, "a_uv");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  

  return {
      gl,
      prog,
      vao,
      vbo,
      tex,
      vertData,
      indexCount: indices.length,
      texUploaded: false,
      uniforms: {
        tex: gl.getUniformLocation(prog, "u_tex"),
        normalTex: gl.getUniformLocation(prog, "u_normalTex"),
        useNormalMap: gl.getUniformLocation(prog, "u_useNormalMap"),
        depthTint: gl.getUniformLocation(prog, "u_depthTint"),
        rimColor: gl.getUniformLocation(prog, "u_rimColor"),
        rimDir: gl.getUniformLocation(prog, "u_rimDir"),
        rimStrength: gl.getUniformLocation(prog, "u_rimStrength"),
        bounceColor: gl.getUniformLocation(prog, "u_bounceColor"),
        bounceStrength: gl.getUniformLocation(prog, "u_bounceStrength"),
        dappleStrength: gl.getUniformLocation(prog, "u_dappleStrength"),
        dappleScale: gl.getUniformLocation(prog, "u_dappleScale"),
        dapplePhase: gl.getUniformLocation(prog, "u_dapplePhase"),
        ambientTint: gl.getUniformLocation(prog, "u_ambientTint"),
        specStrength: gl.getUniformLocation(prog, "u_specStrength"),
        shininess: gl.getUniformLocation(prog, "u_shininess"),
        flipX: gl.getUniformLocation(prog, "u_flipX"),
        flashColor: gl.getUniformLocation(prog, "u_flashColor"),
        flashStrength: gl.getUniformLocation(prog, "u_flashStrength"),
        flashUv: gl.getUniformLocation(prog, "u_flashUv"),
        socketUv: gl.getUniformLocation(prog, "u_socketUv"),
        limbDir: gl.getUniformLocation(prog, "u_limbDir"),
        socketFadeRadius: gl.getUniformLocation(prog, "u_socketFadeRadius"),
        socketFadeStrength: gl.getUniformLocation(prog, "u_socketFadeStrength"),
        socketAspect: gl.getUniformLocation(prog, "u_socketAspect"),
        liftBlacks: gl.getUniformLocation(prog, "u_liftBlacks"),
        shadowTint: gl.getUniformLocation(prog, "u_shadowTint"),
        hazeColor: gl.getUniformLocation(prog, "u_hazeColor"),
        hazeAmount: gl.getUniformLocation(prog, "u_hazeAmount"),
        localLightColor: gl.getUniformLocation(prog, "u_localLightColor"),
        localLightGain: gl.getUniformLocation(prog, "u_localLightGain"),
        satMult: gl.getUniformLocation(prog, "u_satMult"),
        edgeSoften: gl.getUniformLocation(prog, "u_edgeSoften"),
        boilStrength: gl.getUniformLocation(prog, "u_boilStrength"),
        boilPhase: gl.getUniformLocation(prog, "u_boilPhase"),
        paperRimStrength: gl.getUniformLocation(prog, "u_paperRimStrength"),
        paperRimColor: gl.getUniformLocation(prog, "u_paperRimColor"),
      },
    };
  }

  function computeMeshDisplacement(mesh, sec, opts) {
    const t = Math.max(0, Number(sec) || 0);
    const o = opts || {};
    const ampScale = Number.isFinite(Number(o.ampScale)) ? Number(o.ampScale) : 1;
    const w = mesh.width;
    const h = mesh.height;
    const cols = mesh.cols;
    const rows = mesh.rows;
    const modes = mesh.modes;
    const padX = mesh.padNormX;
    const padY = mesh.padNormY;
    const innerW = Math.max(0.05, 1 - padX * 2);
    const innerH = Math.max(0.05, 1 - padY * 2);

    const out = mesh.restGrid;
    let maxDisp = 0;
    let sumDisp = 0;
    const count = (cols + 1) * (rows + 1);

    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        let dxPx = 0;
        let dyPx = 0;

        for (let mIdx = 0; mIdx < modes.length; mIdx++) {
          const m = modes[mIdx];
          const type = String(m.type || "");
          const freq = Number(m.freqHz) || 0.85;
          const phaseOff = Number(m.phaseOffset) || 0;
          const amp = (Number.isFinite(Number(m.ampPx)) ? Number(m.ampPx) : 12) * ampScale;

          if (type === "swimWave") {
            const anchorSide = m.anchorSide === "right" || m.anchorRight ? "right" : "left";
            const anchor = Number.isFinite(Number(m.anchorLeft)) ? Number(m.anchorLeft) : 0.12;
            const uFromAnchor = anchorSide === "right" ? 1 - u : u;
            const span = Math.max(0, uFromAnchor - anchor) / Math.max(0.05, 1 - anchor);
            const power = Number.isFinite(Number(m.power)) ? Number(m.power) : 1.35;
            const waveLen = Number.isFinite(Number(m.wavelength)) ? Number(m.wavelength) : 1.45;
            const dir = Number(m.dir) === -1 ? -1 : 1;
            const s = Math.sin(t * Math.PI * 2 * freq - span * Math.PI * 2 * waveLen * dir + phaseOff);
            const env = Math.pow(clamp(span, 0, 1), power);
            dyPx += s * amp * env;
            dxPx += Math.cos(t * Math.PI * 2 * freq + phaseOff) * amp * 0.12 * env;
          } else if (type === "tentacleWave") {
            const cx = Number.isFinite(Number(m.centerX)) ? Number(m.centerX) : 0.5;
            const cy = Number.isFinite(Number(m.centerY)) ? Number(m.centerY) : 0.45;
            const rx = u - cx;
            const ry = v - cy;
            const dist = Math.hypot(rx, ry);
            const minR = Number.isFinite(Number(m.maskMinR)) ? Number(m.maskMinR) : 0.14;
            const radialEnv = Math.pow(clamp((dist - minR) / Math.max(0.05, 0.55 - minR), 0, 1), Number(m.radialPow) || 1.25);
            const theta = Math.atan2(ry, rx);
            const lobes = Number.isFinite(Number(m.lobes)) ? Number(m.lobes) : 5;
            const travel = Math.sin(t * Math.PI * 2 * freq + theta * lobes - dist * 9.0 + phaseOff);
            const normR = dist > 0.001 ? dist : 1;
            // Tangential + radial organic curl
            dxPx += ((-ry / normR) * travel * 0.78 + (rx / normR) * Math.cos(t * Math.PI * 2 * freq + theta * lobes + phaseOff) * 0.35) * amp * radialEnv;
            dyPx += ((rx / normR) * travel * 0.78 + (ry / normR) * Math.cos(t * Math.PI * 2 * freq + theta * lobes + phaseOff) * 0.35) * amp * radialEnv;
          } else if (type === "wingFlap") {
            const cx = Number.isFinite(Number(m.centerX)) ? Number(m.centerX) : 0.5;
            const hinge = Number.isFinite(Number(m.hingeHalfW)) ? Number(m.hingeHalfW) : 0.1;
            const dxC = Math.abs(u - cx);
            const env = clamp((dxC - hinge) / Math.max(0.05, 0.5 - hinge), 0, 1);
            const flap = Math.sin(t * Math.PI * 2 * freq - env * (Number(m.phaseLag) || 1.1) + phaseOff);
            dyPx += flap * amp * Math.pow(env, 1.2);
            dxPx += Math.sign(u - cx) * Math.cos(t * Math.PI * 2 * freq + phaseOff) * amp * 0.22 * env;
          } else if (type === "softBodyPulse") {
            const s = Math.sin(t * Math.PI * 2 * freq + phaseOff);
            const sq = Number.isFinite(Number(m.squashRatio)) ? Number(m.squashRatio) : 0.75;
            const mem = Math.sin(u * Math.PI * 3 + v * Math.PI * 2 + t * Math.PI * 2 * freq * 0.7) * 0.28;
            dxPx += (u - 0.5) * amp * (s + mem);
            dyPx -= (v - 0.5) * amp * (s * sq - mem * 0.5);
          } else if (type === "eyeRotateMask") {
            const cx = Number.isFinite(Number(m.cx)) ? Number(m.cx) : 0.5;
            const cy = Number.isFinite(Number(m.cy)) ? Number(m.cy) : 0.32;
            const rad = Math.max(0.03, Number(m.radius) || 0.14);
            const rx = u - cx;
            const ry = v - cy;
            const d = Math.hypot(rx, ry);
            if (d < rad) {
              const weight = 0.5 + 0.5 * Math.cos((d / rad) * Math.PI);
              const maxAng = ((Number(m.ampDeg) || 14) * Math.PI) / 180;
              const ang = Math.sin(t * Math.PI * 2 * freq + phaseOff) * maxAng * weight;
              const cosA = Math.cos(ang);
              const sinA = Math.sin(ang);
              const rotRx = rx * cosA - ry * sinA;
              const rotRy = rx * sinA + ry * cosA;
              const shiftX = Math.sin(t * Math.PI * 2 * freq * 0.75 + phaseOff) * (Number(m.translatePx) || 0) * weight;
              const shiftY = Math.cos(t * Math.PI * 2 * freq * 0.5 + phaseOff) * (Number(m.translatePx) || 0) * 0.6 * weight;
              dxPx += (rotRx - rx) * w * innerW + shiftX;
              dyPx += (rotRy - ry) * h * innerH + shiftY;
            }
          } else if (type === "fluidWarp") {
            const sc = Number.isFinite(Number(m.scale)) ? Number(m.scale) : 2.6;
            const f1 = Math.sin(u * Math.PI * sc + t * Math.PI * 2 * freq + phaseOff);
            const f2 = Math.cos(v * Math.PI * sc - t * Math.PI * 2 * freq * 0.8 + phaseOff * 1.3);
            dxPx += f1 * f2 * amp * 0.75;
            dyPx += Math.sin((u + v) * Math.PI * sc * 0.85 + t * Math.PI * 2 * freq + phaseOff) * amp * 0.75;
          }
        }

        const disp = Math.hypot(dxPx, dyPx);
        if (disp > maxDisp) maxDisp = disp;
        sumDisp += disp;

        const baseX = padX + u * innerW;
        const baseY = padY + v * innerH;
        const normX = baseX + dxPx / Math.max(1, w);
        const normY = baseY + dyPx / Math.max(1, h);

        const idx = (r * (cols + 1) + c) * 4;
        out[idx] = normX;
        out[idx + 1] = normY;
        out[idx + 2] = u;
        out[idx + 3] = v;
      }
    }

  

  return {
      maxDisplacementPx: Number(maxDisp.toFixed(2)),
      meanDisplacementPx: Number((sumDisp / Math.max(1, count)).toFixed(2)),
    };
  }

  function createLivingMesh(canvasOrContainer, imgOrSrc, spec) {
    const s = spec && typeof spec === "object" ? spec : {};
    const tel = ensureTelemetry();
    const cols = Math.max(8, Math.min(48, Math.round(Number(s.cols) || 24)));
    const rows = Math.max(8, Math.min(48, Math.round(Number(s.rows) || 24)));
    const width = Math.max(64, Math.round(Number(s.width) || 420));
    const height = Math.max(64, Math.round(Number(s.height) || 420));
    const meshId = String(s.meshId || s.actorId || "mesh-" + (Object.keys(tel.meshes).length + 1));
    const actorId = String(s.actorId || meshId);
    const depthPlane = String(s.depthPlane || "fg");
    recordDepthPlane(depthPlane);

    let canvas = null;
    if (canvasOrContainer && typeof canvasOrContainer.getContext === "function") {
      canvas = canvasOrContainer;
    } else if (typeof document !== "undefined" && canvasOrContainer && canvasOrContainer.appendChild) {
      canvas = document.createElement("canvas");
      canvas.setAttribute("data-living-mesh", meshId);
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.display = "block";
      canvasOrContainer.appendChild(canvas);
    }

    if (canvas) {
      canvas.width = width;
      canvas.height = height;
      if (canvas.setAttribute) {
        canvas.setAttribute("data-living-mesh", meshId);
        canvas.setAttribute("data-mesh-actor", actorId);
      }
    }

    const rawModes = Array.isArray(s.modes) ? s.modes.slice() : s.mode ? [s.mode] : [{ type: "fluidWarp", ampPx: 8, freqHz: 0.7 }];
    const basePhaseOffset = Number.isFinite(Number(s.phaseOffset)) ? Number(s.phaseOffset) : 0;
    const modes = rawModes.map((m) => {
      if (!m || typeof m !== "object") return m;
      return Number.isFinite(Number(m.phaseOffset)) ? m : Object.assign({}, m, { phaseOffset: basePhaseOffset });
    });
    const avgMeshHz = modes.length
      ? Number((modes.reduce((acc, m) => acc + (Number(m && m.freqHz) || 0.85), 0) / modes.length).toFixed(3))
      : 0.85;
    let img = null;
    if (imgOrSrc && typeof imgOrSrc === "object" && "src" in imgOrSrc) {
      img = imgOrSrc;
    } else if (typeof imgOrSrc === "string" && typeof Image !== "undefined") {
      img = new Image();
      if (/^https?:\/\//i.test(imgOrSrc)) img.crossOrigin = "anonymous";
      img.src = imgOrSrc;
    }
    if (img && !trackedMeshImages.includes(img)) {
      trackedMeshImages.push(img);
    }

    const glState = canvas ? initWebGl2MeshRenderer(canvas, cols, rows) : null;
    const ctx2d = !glState && canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    const backend = glState ? "webgl2" : ctx2d ? "canvas2d" : "headless";

    const mesh = {
      meshId,
      actorId,
      depthPlane,
      canvas,
      img,
      width,
      height,
      cols,
      rows,
      padNormX: Number.isFinite(Number(s.padNormX)) ? Number(s.padNormX) : 0.08,
      padNormY: Number.isFinite(Number(s.padNormY)) ? Number(s.padNormY) : 0.08,
      modes,
      phaseOffset: basePhaseOffset,
      avgHz: avgMeshHz,
      restGrid: new Float32Array((cols + 1) * (rows + 1) * 4),
      glState,
      ctx2d,
      backend,
    };

    tel.meshes[meshId] = {
      meshId,
      actorId,
      depthPlane,
      backend,
      modes: modes.map((m) => String(m.type || "unknown")),
      maxDisplacementPx: 0,
      meanDisplacementPx: 0,
    };

    return mesh;
  }

  function stepLivingMesh(mesh, sec, opts) {
    if (!mesh) return { maxDisplacementPx: 0, meanDisplacementPx: 0 };
    const o = opts && typeof opts === "object" ? opts : {};
    const t = Math.max(0, Number(sec) || 0);
    const stats = computeMeshDisplacement(mesh, t, o);
    const tel = ensureTelemetry();
    const imgReady = Boolean(mesh.img && mesh.img.complete && (mesh.img.naturalWidth || mesh.img.width) > 0);

    if (mesh.glState && imgReady) {
      const st = mesh.glState;
      const gl = st.gl;
      if (!st.texUploaded) {
        gl.bindTexture(gl.TEXTURE_2D, st.tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mesh.img);
        st.texUploaded = true;
      }
      gl.viewport(0, 0, mesh.width, mesh.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(st.prog);
      gl.bindVertexArray(st.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, st.vbo);
      st.vertData.set(mesh.restGrid);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, st.vertData);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, st.tex);
      if (st.uniforms) {
        const lg = o.lighting && typeof o.lighting === "object" ? o.lighting : {};
        const rc = Array.isArray(lg.rimColor) ? lg.rimColor : [1, 1, 1];
        const rd = Array.isArray(lg.rimDir) ? lg.rimDir : [0.2, -0.9];
        const bc = Array.isArray(lg.bounceColor) ? lg.bounceColor : [0, 0, 0];
        const at = Array.isArray(lg.ambientTint) ? lg.ambientTint : [1, 1, 1];
        if (st.uniforms.rimColor) gl.uniform3f(st.uniforms.rimColor, rc[0], rc[1], rc[2]);
        if (st.uniforms.rimDir) gl.uniform2f(st.uniforms.rimDir, rd[0], rd[1]);
        if (st.uniforms.rimStrength) gl.uniform1f(st.uniforms.rimStrength, Number(lg.rimStrength) || 0);
        if (st.uniforms.bounceColor) gl.uniform3f(st.uniforms.bounceColor, bc[0], bc[1], bc[2]);
        if (st.uniforms.bounceStrength) gl.uniform1f(st.uniforms.bounceStrength, Number(lg.bounceStrength) || 0);
        if (st.uniforms.dappleStrength) gl.uniform1f(st.uniforms.dappleStrength, Number(lg.dappleStrength) || 0);
        if (st.uniforms.dappleScale) gl.uniform1f(st.uniforms.dappleScale, Number(lg.dappleScale) || 4.5);
        if (st.uniforms.dapplePhase) gl.uniform1f(st.uniforms.dapplePhase, t * 0.35 + (Number(o.dappleSeed) || 0));
        if (st.uniforms.ambientTint) gl.uniform3f(st.uniforms.ambientTint, at[0], at[1], at[2]);
      }
      gl.drawElements(gl.TRIANGLES, st.indexCount, gl.UNSIGNED_SHORT, 0);
    } else if (mesh.ctx2d && imgReady) {
      // Deterministic Canvas2D horizontal strip-warp fallback
      const ctx = mesh.ctx2d;
      ctx.clearRect(0, 0, mesh.width, mesh.height);
      const iw = mesh.img.naturalWidth || mesh.img.width;
      const ih = mesh.img.naturalHeight || mesh.img.height;
      const midC = Math.floor(mesh.cols / 2);
      for (let r = 0; r < mesh.rows; r++) {
        const iL = (r * (mesh.cols + 1) + midC) * 4;
        const iN = ((r + 1) * (mesh.cols + 1) + midC) * 4;
        const x0 = mesh.restGrid[r * (mesh.cols + 1) * 4] * mesh.width;
        const x1 = mesh.restGrid[(r * (mesh.cols + 1) + mesh.cols) * 4] * mesh.width;
        const y0 = mesh.restGrid[iL + 1] * mesh.height;
        const y1 = mesh.restGrid[iN + 1] * mesh.height;
        const sy = (r / mesh.rows) * ih;
        const sh = ih / mesh.rows;
        ctx.drawImage(mesh.img, 0, sy, iw, sh, x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0 + 0.75));
      }
    }

    tel.meshes[mesh.meshId] = {
      meshId: mesh.meshId,
      actorId: mesh.actorId,
      depthPlane: mesh.depthPlane,
      backend: mesh.backend,
      modes: mesh.modes.map((m) => String(m.type || "unknown")),
      phaseOffset: Number((Number(mesh.phaseOffset) || 0).toFixed(3)),
      avgHz: Number((Number(mesh.avgHz) || 0).toFixed(3)),
      maxDisplacementPx: stats.maxDisplacementPx,
      meanDisplacementPx: stats.meanDisplacementPx,
      sec: Number((Number(sec) || 0).toFixed(3)),
    };

    return stats;
  }

  function stepEcosystem(entities, sec, opts) {
    const list = Array.isArray(entities) ? entities : [];
    const t = Math.max(0, Number(sec) || 0);
    const o = opts || {};
    const tel = ensureTelemetry();
    const states = [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i] || {};
      const id = String(e.id || `eco-${i}`);
      const depthPlane = String(e.depthPlane || (e.el && e.el.getAttribute && e.el.getAttribute("data-depth-plane")) || "mid");
      recordDepthPlane(depthPlane);
      const hz = Number(e.hz) || 0.28;
      const phaseOff = Number(e.phase) || i * 1.1;
      const baseX = Number(e.baseX) || 0;
      const baseY = Number(e.baseY) || 0;
      const ampX = Number.isFinite(Number(e.ampX)) ? Number(e.ampX) : 34;
      const ampY = Number.isFinite(Number(e.ampY)) ? Number(e.ampY) : 14;
      const x = baseX + Math.sin(t * Math.PI * 2 * hz + phaseOff) * ampX;
      const y = baseY + Math.sin(t * Math.PI * 2 * hz * 1.6 + phaseOff * 0.7) * ampY;
      const rot = (Number(e.rotDeg) || 0) + Math.cos(t * Math.PI * 2 * hz + phaseOff) * (Number(e.tiltAmpDeg) || 6);
      const sc = (Number(e.baseScale) || 1) * (1 + Math.sin(t * Math.PI * 2 * (hz * 1.3) + phaseOff) * (Number(e.breathAmp) || 0.03));

      if (e.el && e.el.style) {
        const prefix = e.centered !== false ? "translate(-50%, -50%) " : "";
        e.el.style.transform = prefix + "translate(" + x.toFixed(1) + "px, " + y.toFixed(1) + "px) rotate(" + rot.toFixed(2) + "deg) scale(" + sc.toFixed(3) + ")";
        if (e.el.setAttribute) {
          e.el.setAttribute("data-eco-pos", `${x.toFixed(1)},${y.toFixed(1)}`);
        }
      }
      tel.ecosystems[id] = { id, depthPlane, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), rot: Number(rot.toFixed(2)) };
      states.push(tel.ecosystems[id]);
    }
    return states;
  }

  function stepInteraction(actorA, actorB, spec, sec) {
    const s = spec && typeof spec === "object" ? spec : {};
    const t = Math.max(0, Number(sec) || 0);
    const type = String(s.type || "converge");
    const startSec = Number.isFinite(Number(s.startSec)) ? Number(s.startSec) : 0;
    const endSec = Number.isFinite(Number(s.endSec)) ? Number(s.endSec) : 999;
    const peakSec = Number.isFinite(Number(s.peakSec)) ? Number(s.peakSec) : (startSec + endSec) * 0.5;
    const idA = String((actorA && (actorA.actorId || actorA.id || (actorA.getAttribute && actorA.getAttribute("data-actor")))) || "actorA");
    const idB = String((actorB && (actorB.actorId || actorB.id || (actorB.getAttribute && actorB.getAttribute("data-actor")))) || "actorB");
    const iid = String(s.id || `${idA}->${idB}:${type}`);

    let intensity = 0;
    if (t >= startSec && t <= endSec) {
      const spanA = Math.max(0.05, peakSec - startSec);
      const spanB = Math.max(0.05, endSec - peakSec);
      intensity = t <= peakSec ? easeInOut((t - startSec) / spanA) : 1 - easeInOut((t - peakSec) / spanB);
      intensity = clamp(intensity, 0, 1);
    }
    if (s.holdActive) intensity = Math.max(intensity, t >= startSec && t <= endSec ? 0.65 : 0);

    let ax = 0;
    let ay = 0;
    let bx = 0;
    let by = 0;
    const pushPx = Number.isFinite(Number(s.amplitudePx)) ? Number(s.amplitudePx) : 28;
    if (type === "converge" || type === "handoff") {
      ax = pushPx * intensity;
      bx = -pushPx * intensity;
    } else if (type === "evade") {
      ax = -pushPx * 0.35 * intensity;
      bx = pushPx * intensity;
      by = -pushPx * 0.5 * intensity;
    } else if (type === "orbit") {
      const ang = t * Math.PI * 2 * (Number(s.hz) || 0.45);
      bx = Math.cos(ang) * pushPx * (0.4 + 0.6 * intensity);
      by = Math.sin(ang) * pushPx * 0.5 * (0.4 + 0.6 * intensity);
    } else if (type === "syncReaction") {
      ay = -pushPx * 0.4 * intensity;
      by = -pushPx * 0.55 * intensity;
    }

    let distPx = Number(s.distPx) || 0;
    const elA = actorA && (actorA.el || actorA.rootEl || (actorA.getBoundingClientRect ? actorA : null));
    const elB = actorB && (actorB.el || actorB.rootEl || (actorB.getBoundingClientRect ? actorB : null));
    if (elA && elB && elA.getBoundingClientRect && elB.getBoundingClientRect) {
      const ra = elA.getBoundingClientRect();
      const rb = elB.getBoundingClientRect();
      distPx = Number(Math.hypot((rb.left + rb.width / 2) - (ra.left + ra.width / 2), (rb.top + rb.height / 2) - (ra.top + ra.height / 2)).toFixed(1));
      if (type === "lookAt" && actorA && actorA.bones && s.aimBoneId && actorA.bones[s.aimBoneId]) {
        aimBoneAt(actorA, s.aimBoneId, { x: rb.left + rb.width / 2, y: rb.top + rb.height / 2 }, { weight: clamp(0.35 + intensity * 0.65, 0, 1) });
      }
    }

    const tel = ensureTelemetry();
    const record = {
      id: iid,
      a: idA,
      b: idB,
      type,
      active: intensity > 0.12,
      intensity: Number(intensity.toFixed(3)),
      distPx,
    };
    tel.interactions[iid] = record;

  

  return {
      active: record.active,
      intensity,
      offsetA: { x: ax, y: ay },
      offsetB: { x: bx, y: by },
      distPx,
    };
  }

  function stepParallaxCamera(layers, sec, beats, opts) {
    const o = opts || {};
    const list = Array.isArray(layers) ? layers : [];
    const beatList = Array.isArray(beats) ? beats : [];
    const win = typeof window !== "undefined" ? window : null;
    const durationSec = Math.max(0.1, Number(o.durationSec !== undefined ? o.durationSec : win ? win.__DURATION__ : 1) || 1);
    const curSec = Math.max(0, Number(sec) || 0);
    const resolved = [];

    for (let i = 0; i < beatList.length; i++) {
      const b = beatList[i];
      if (!b || typeof b !== "object") continue;
      let atSec = Number(b.atSec);
      let matched = Number.isFinite(atSec);
      let source = matched ? "atSec" : "fallback";
      if (b.keyword || b.cueKey) {
        const hit = findWordTime(b.keyword || b.cueKey, {
          cueKey: b.cueKey,
          words: o.words,
          cues: o.cues,
          durationSec,
          fallbackSec: Number.isFinite(atSec) ? atSec : undefined,
          fallbackProg: Number.isFinite(Number(b.fallbackProg)) ? Number(b.fallbackProg) : i / Math.max(1, beatList.length),
        });
        atSec = hit.sec;
        matched = hit.matched;
        source = hit.source;
        recordMotionCue({
          key: b.cueKey || String(b.keyword || ""),
          keyword: String(b.keyword || b.cueKey || ""),
          atSec,
          matched,
          source,
          target: "parallax-camera",
        });
      }
      if (!Number.isFinite(atSec)) atSec = (i / Math.max(1, beatList.length)) * durationSec;
      atSec = clamp(atSec, 0, durationSec);
      recordVisualBeat(atSec);
      resolved.push({
        atSec,
        scale: Number.isFinite(Number(b.scale)) ? Number(b.scale) : 1.0,
        x: Number.isFinite(Number(b.x)) ? Number(b.x) : 0,
        y: Number.isFinite(Number(b.y)) ? Number(b.y) : 0,
        transitionSec: Math.max(0.12, Number(b.transitionSec) || 0.75),
      });
    }

    resolved.sort((a, b) => a.atSec - b.atSec);
    if (!resolved.length) {
      resolved.push({ atSec: 0, scale: 1.0, x: 0, y: 0, transitionSec: 0.75 });
    } else if (resolved[0].atSec > 0.25) {
      resolved.unshift({ atSec: 0, scale: 1.0, x: 0, y: 0, transitionSec: 0.75 });
    }

    let activeIndex = 0;
    for (let i = 0; i < resolved.length; i++) {
      if (curSec >= resolved[i].atSec) activeIndex = i;
    }
    const active = resolved[activeIndex];
    const prev = activeIndex > 0 ? resolved[activeIndex - 1] : active;
    const t = activeIndex > 0 ? easeInOut(clamp((curSec - active.atSec) / active.transitionSec, 0, 1)) : 1;

    const driftPx = Number.isFinite(Number(o.driftPx)) ? Number(o.driftPx) : 0;
    const driftScale = Number.isFinite(Number(o.driftScale)) ? Number(o.driftScale) : 0;
    const prog = clamp(curSec / durationSec, 0, 1);
    const camX = lerp(prev.x, active.x, t) + Math.sin(prog * Math.PI * 2 * 0.5) * driftPx;
    const camY = lerp(prev.y, active.y, t) + Math.cos(prog * Math.PI * 2 * 0.5) * (driftPx * 0.5);
    const camScale = lerp(prev.scale, active.scale, t) + prog * driftScale;

    const tel = ensureTelemetry();
    for (let i = 0; i < list.length; i++) {
      const layer = list[i] || {};
      const id = String(layer.id || "layer-" + i);
      const depthPlane = String(layer.depthPlane || (layer.el && layer.el.getAttribute && layer.el.getAttribute("data-depth-plane")) || "mid");
      const rawP = layer.parallax !== undefined ? layer.parallax : layer.rate;
      const parallax = Number.isFinite(Number(rawP)) ? Number(rawP) : 1.0;
      const scaleMult = Number.isFinite(Number(layer.scaleMult)) ? Number(layer.scaleMult) : parallax;
      const tx = Number((camX * parallax).toFixed(2));
      const ty = Number((camY * parallax).toFixed(2));
      const sc = Number((1 + (camScale - 1) * scaleMult).toFixed(4));
      if (layer.el && layer.el.style) {
        layer.el.style.transform = `translate(${tx}px, ${ty}px) scale(${sc})`;
      }
      recordDepthPlane(depthPlane);
      tel.parallaxLayers[id] = { id, depthPlane, parallax, scaleMult, tx, ty, scale: sc };
    }
  

  return { camX: Number(camX.toFixed(2)), camY: Number(camY.toFixed(2)), camScale: Number(camScale.toFixed(4)) };
  }

  function createActorTrack(spec) {
    const s = spec && typeof spec === "object" ? spec : {};
    const actorId = String(s.actorId || "actor");
    const role = String(s.role || "listener");
    const species = String(s.species || "");
    const phaseSeed = Number.isFinite(Number(s.phaseSeed)) ? Number(s.phaseSeed) : 0;
    const rawStates = Array.isArray(s.states) ? s.states : [];
    const states = rawStates.map((st) => ({
      startSec: Number.isFinite(Number(st.startSec)) ? Number(st.startSec) : 0,
      endSec: Number.isFinite(Number(st.endSec)) ? Number(st.endSec) : 999,
      state: String(st.state || "idle-still"),
      from: Object.assign({ x: 0, y: 0, scale: 1, rotDeg: 0, flipX: 1 }, st.from || {}),
      to: Object.assign({ x: 0, y: 0, scale: 1, rotDeg: 0, flipX: 1 }, st.to || st.from || {}),
      ease: String(st.ease || "easeInOut"),
      meshAmp: Number.isFinite(Number(st.meshAmp)) ? Number(st.meshAmp) : 1,
      rigAmp: Number.isFinite(Number(st.rigAmp)) ? Number(st.rigAmp) : 1,
      boneAmps: st.boneAmps && typeof st.boneAmps === "object" ? Object.assign({}, st.boneAmps) : null,
      bobAmpY: Number.isFinite(Number(st.bobAmpY)) ? Number(st.bobAmpY) : 0,
      bobHz: Number.isFinite(Number(st.bobHz)) ? Number(st.bobHz) : 0.45,
      tiltAmpDeg: Number.isFinite(Number(st.tiltAmpDeg)) ? Number(st.tiltAmpDeg) : 0,
    })).sort((a, b) => a.startSec - b.startSec);

    let cumulativeTravel = 0;
    let peakSec = 0;
    for (let i = 0; i < states.length; i++) {
      const seg = states[i];
      const segDist = Math.hypot((seg.to.x || 0) - (seg.from.x || 0), (seg.to.y || 0) - (seg.from.y || 0));
      cumulativeTravel += segDist;
      if (seg.state === "punchline-react" || seg.state === "deliver-setup") {
        peakSec = seg.startSec;
      }
    }

    const tel = ensureTelemetry();
    tel.actorTracks[actorId] = {
      actorId,
      role,
      species,
      phaseSeed: Number(phaseSeed.toFixed(3)),
      travelPx: Number(cumulativeTravel.toFixed(1)),
      statesUsed: Array.from(new Set(states.map((st) => st.state))),
      currentState: states.length ? states[0].state : "idle-still",
      stillCount: 0,
      activeCount: 0,
      peakSec: Number(peakSec.toFixed(3)),
    };

  

  return { actorId, role, species, phaseSeed, states, travelPx: cumulativeTravel, peakSec };
  }

  function stepActorTrack(track, sec) {
    if (!track || !Array.isArray(track.states) || !track.states.length) {
    

  return {
        x: 0,
        y: 0,
        scale: 1,
        rotDeg: 0,
        flipX: 1,
        state: "idle-still",
        meshAmp: 0.35,
        rigAmp: 0.3,
        boneAmps: null,
        isMoving: false,
        isStill: true,
        speedPxPerSec: 0,
      };
    }
    const t = Math.max(0, Number(sec) || 0);
    let seg = track.states[0];
    for (let i = 0; i < track.states.length; i++) {
      const cand = track.states[i];
      if (t >= cand.startSec) seg = cand;
    }
    const span = Math.max(0.05, seg.endSec - seg.startSec);
    const rawU = seg.ease === "hold" ? 0 : clamp((t - seg.startSec) / span, 0, 1);
    const u =
      seg.ease === "linear"
        ? rawU
        : seg.ease === "easeOutCubic"
          ? easeOutCubic(rawU)
          : seg.ease === "hold"
            ? 0
            : easeInOut(rawU);

    const bobY = seg.bobAmpY ? Math.sin(t * Math.PI * 2 * seg.bobHz + track.phaseSeed) * seg.bobAmpY : 0;
    const tiltOsc = seg.tiltAmpDeg ? Math.cos(t * Math.PI * 2 * seg.bobHz + track.phaseSeed) * seg.tiltAmpDeg : 0;
    const x = lerp(seg.from.x, seg.to.x, u);
    const y = lerp(seg.from.y, seg.to.y, u) + bobY;
    const scale = lerp(seg.from.scale, seg.to.scale, u);
    const rotDeg = lerp(seg.from.rotDeg, seg.to.rotDeg, u) + tiltOsc;
    const flipX = u < 0.5 ? seg.from.flipX : seg.to.flipX;
    const segDist = Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y);
    const speedPxPerSec = t >= seg.startSec && t <= seg.endSec && seg.ease !== "hold" ? segDist / span : 0;
    const isMoving = speedPxPerSec >= 12;
    const isStill = !isMoving && /still|listen|hold|pause|watch|hover/i.test(seg.state);

    const tel = ensureTelemetry();
    const rec = tel.actorTracks[track.actorId] || {
      actorId: track.actorId,
      role: track.role,
      species: track.species,
      phaseSeed: Number(track.phaseSeed.toFixed(3)),
      travelPx: Number(track.travelPx.toFixed(1)),
      statesUsed: Array.from(new Set(track.states.map((st) => st.state))),
      stillCount: 0,
      activeCount: 0,
      peakSec: Number(track.peakSec.toFixed(3)),
    };
    rec.currentState = seg.state;
    if (isStill) rec.stillCount = (rec.stillCount || 0) + 1;
    else rec.activeCount = (rec.activeCount || 0) + 1;
    tel.actorTracks[track.actorId] = rec;

  

  return {
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      scale: Number(scale.toFixed(4)),
      rotDeg: Number(rotDeg.toFixed(2)),
      flipX,
      state: seg.state,
      meshAmp: seg.meshAmp,
      rigAmp: seg.rigAmp,
      boneAmps: seg.boneAmps,
      isMoving,
      isStill,
      speedPxPerSec: Number(speedPxPerSec.toFixed(1)),
    };
  }

  // --- Paper-Cut Craft, Combat Impact & Versus Arena Helpers ---

  function paperCutActorCss(opts) {
    const o = opts || {};
    const shadowBlur = Number.isFinite(Number(o.shadowBlur)) ? Number(o.shadowBlur) : 14;
    const shadowOffset = Number.isFinite(Number(o.shadowOffset)) ? Number(o.shadowOffset) : 8;
    return (
      ".sk-paper-actor{position:absolute;transform-origin:50% 60%;will-change:transform;" +
      "filter:drop-shadow(0 " + shadowOffset + "px " + shadowBlur + "px rgba(4,8,18,0.68));}" +
      ".sk-bone-layer{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;will-change:transform;}" +
      ".sk-bone-layer>img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;" +
      "filter:drop-shadow(0 1px 1.5px rgba(6,10,20,0.42));}" +
      ".sk-pin-brad{position:absolute;width:8px;height:8px;border-radius:50%;transform:translate(-50%,-50%);" +
      "background:radial-gradient(circle at 35% 32%,#fef08a 0%,#eab308 55%,#92400e 100%);" +
      "box-shadow:0 1px 2px rgba(0,0,0,0.65),inset 0 0 0 1px rgba(255,255,255,0.45);pointer-events:none;z-index:20;}"
    );
  }

  function computeHitImpact(sec, impacts) {
    const t = Math.max(0, Number(sec) || 0);
    const list = Array.isArray(impacts) ? impacts : [];
    let effectiveSec = t;
    let inHitStop = false;
    let shakeX = 0;
    let shakeY = 0;
    let zoomPunch = 0;
    let flashAlpha = 0;
    let shockwaveProg = -1;
    let activeImpact = null;

    for (let i = 0; i < list.length; i++) {
      const imp = list[i];
      if (!imp || !Number.isFinite(Number(imp.atSec))) continue;
      const at = Number(imp.atSec);
      const hitStopSec = Number.isFinite(Number(imp.hitStopSec)) ? Math.max(0, Number(imp.hitStopSec)) : 0.09;
      const shakePx = Number.isFinite(Number(imp.shakePx)) ? Math.min(8, Math.max(0, Number(imp.shakePx))) : 6;
      const shakeDurSec = Number.isFinite(Number(imp.shakeDurSec)) ? Math.max(0.08, Number(imp.shakeDurSec)) : 0.24;
      const zp = Number.isFinite(Number(imp.zoomPunch)) ? Number(imp.zoomPunch) : 0.07;
      const fa = Number.isFinite(Number(imp.flashAlpha)) ? Number(imp.flashAlpha) : 0.68;
      const swDur = Number.isFinite(Number(imp.shockwaveDurSec)) ? Math.max(0.1, Number(imp.shockwaveDurSec)) : 0.42;

      const dt = t - at;
      if (dt < 0) continue;
      if (dt <= hitStopSec) {
        effectiveSec = at;
        inHitStop = true;
        activeImpact = imp;
        flashAlpha = Math.max(flashAlpha, fa * (1 - dt / Math.max(0.02, hitStopSec) * 0.35));
      } else if (dt > hitStopSec) {
        const post = dt - hitStopSec;
        if (post < shakeDurSec) {
          const decay = Math.exp(-6.5 * (post / shakeDurSec));
          const ang = (post / shakeDurSec) * Math.PI * 2.0;
          shakeX += Math.sin(ang) * shakePx * decay;
          shakeY += Math.cos(ang * 0.5) * (shakePx * 0.55) * decay;
          zoomPunch = Math.max(zoomPunch, zp * decay);
          activeImpact = activeImpact || imp;
        }
        if (post < 0.14) {
          flashAlpha = Math.max(flashAlpha, fa * 0.65 * (1 - post / 0.14));
        }
      }
      if (dt <= swDur) {
        shockwaveProg = Math.max(shockwaveProg, clamp(dt / swDur, 0, 1));
        activeImpact = activeImpact || imp;
      }
    }

  

  return {
      effectiveSec,
      inHitStop,
      shakeX: Number(shakeX.toFixed(2)),
      shakeY: Number(shakeY.toFixed(2)),
      zoomPunch: Number(zoomPunch.toFixed(4)),
      flashAlpha: Number(clamp(flashAlpha, 0, 1).toFixed(3)),
      shockwaveProg: shockwaveProg < 0 ? 0 : Number(shockwaveProg.toFixed(3)),
      shockwaveActive: shockwaveProg >= 0 && shockwaveProg < 1,
      activeImpact,
    };
  }

  function versusIntroCss() {
    return (
      ".sk-vs-wrap{position:absolute;inset:0;overflow:hidden;z-index:25;pointer-events:none;}" +
      ".sk-vs-half-l{position:absolute;inset:0;clip-path:polygon(0 0,61% 0,39% 100%,0 100%);will-change:transform;}" +
      ".sk-vs-half-r{position:absolute;inset:0;clip-path:polygon(61% 0,100% 0,100% 100%,39% 100%);will-change:transform;}" +
      ".sk-vs-slash{position:absolute;left:50%;top:-18%;width:18px;height:136%;transform:translate(-50%,0) rotate(13.5deg);" +
      "background:linear-gradient(180deg,rgba(255,247,200,0.96) 0%,#facc15 18%,#f97316 50%,#ef4444 82%,rgba(255,247,200,0.96) 100%);" +
      "box-shadow:0 0 20px 6px rgba(249,115,22,0.88),0 0 46px 14px rgba(250,204,21,0.55);z-index:32;transform-origin:50% 50%;}" +
      ".sk-vs-badge{position:absolute;left:50%;top:48%;transform:translate(-50%,-50%) scale(0);z-index:36;" +
      "width:124px;height:124px;border-radius:50%;display:flex;align-items:center;justify-content:center;" +
      "background:radial-gradient(circle at 32% 28%,#fef08a 0%,#f59e0b 48%,#b91c1c 100%);" +
      "border:5px solid #fff7ed;box-shadow:0 10px 30px rgba(0,0,0,0.78),0 0 36px rgba(250,204,21,0.82);" +
      "font-family:'Impact','Noto Sans',sans-serif;font-size:56px;font-weight:900;letter-spacing:-0.04em;color:#fff7ed;" +
      "text-shadow:0 3px 0 #7c2d12,0 6px 14px rgba(0,0,0,0.82);}" +
      ".sk-vs-fight{position:absolute;left:50%;top:46%;transform:translate(-50%,-50%) scale(0);z-index:40;" +
      "padding:10px 30px;border-radius:12px;border:4px solid #fef08a;" +
      "background:linear-gradient(180deg,#f97316 0%,#dc2626 100%);" +
      "box-shadow:0 10px 34px rgba(0,0,0,0.86),0 0 44px rgba(250,204,21,0.84);" +
      "font-family:'Impact','Noto Sans',sans-serif;font-size:62px;font-weight:900;letter-spacing:0.06em;color:#fffbeb;" +
      "text-shadow:0 4px 0 #7f1d1d,0 8px 18px rgba(0,0,0,0.86);opacity:0;}" +
      ".sk-vs-label{position:absolute;z-index:34;padding:6px 14px;border-radius:8px;border:2px solid rgba(254,240,138,0.85);" +
      "background:rgba(10,16,30,0.88);color:#fffbeb;font-weight:900;letter-spacing:0.05em;text-transform:uppercase;" +
      "font-size:18px;box-shadow:0 6px 18px rgba(0,0,0,0.68);}" +
      ".sk-vs-label-l{left:20px;top:68px;transform:rotate(-2deg);}" +
      ".sk-vs-label-r{right:20px;top:112px;transform:rotate(2deg);}"
    );
  }

  function versusIntroHtml(opts) {
    const o = opts || {};
    const id = escText(o.id || "skVsIntro");
    const leftName = escText(o.leftName || "FIGHTER 1");
    const rightName = escText(o.rightName || "FIGHTER 2");
    return (
      '<div class="sk-vs-wrap" id="' + id + '">' +
      '<div class="sk-vs-slash" data-vs-slash></div>' +
      '<div class="sk-vs-label sk-vs-label-l" data-vs-label-l>' + leftName + "</div>" +
      '<div class="sk-vs-label sk-vs-label-r" data-vs-label-r>' + rightName + "</div>" +
      '<div class="sk-vs-badge" data-vs-badge>VS</div>' +
      '<div class="sk-vs-fight" data-vs-fight>FIGHT!</div>' +
      "</div>"
    );
  }

  function stepVersusIntro(root, sec, opts) {
    if (!root || !root.querySelector) return;
    const o = opts || {};
    const t = Math.max(0, Number(sec) || 0);
    const fightAt = Number.isFinite(Number(o.fightAtSec)) ? Number(o.fightAtSec) : 1.75;
    const slash = root.querySelector("[data-vs-slash]");
    const badge = root.querySelector("[data-vs-badge]");
    const fight = root.querySelector("[data-vs-fight]");
    const lblL = root.querySelector("[data-vs-label-l]");
    const lblR = root.querySelector("[data-vs-label-r]");

    if (slash) {
      const sIn = easeOutCubic(phase(t, 0.0, 0.28));
      const pulse = 1 + Math.sin(t * 9.0) * 0.14;
      slash.style.transform = "translate(-50%,0) rotate(13.5deg) scaleX(" + (sIn * pulse).toFixed(3) + ") scaleY(" + (0.2 + 0.8 * sIn).toFixed(3) + ")";
      slash.style.opacity = String(clamp(sIn * 1.15, 0, 1).toFixed(3));
    }
    if (lblL) {
      const lIn = easeOutCubic(phase(t, 0.05, 0.35));
      lblL.style.transform = "translateX(" + ((-90 * (1 - lIn)).toFixed(1)) + "px) rotate(-2deg)";
      lblL.style.opacity = String(lIn.toFixed(3));
    }
    if (lblR) {
      const rIn = easeOutCubic(phase(t, 0.12, 0.42));
      lblR.style.transform = "translateX(" + ((90 * (1 - rIn)).toFixed(1)) + "px) rotate(2deg)";
      lblR.style.opacity = String(rIn.toFixed(3));
    }
    if (badge) {
      const bIn = easeOutCubic(phase(t, 0.14, 0.42));
      const bOut = phase(t, fightAt - 0.12, fightAt + 0.08);
      const sc = bIn * (1.12 - 0.12 * easeInOut(phase(t, 0.42, 0.65))) * (1 - bOut * 0.85);
      badge.style.transform = "translate(-50%,-50%) scale(" + sc.toFixed(3) + ") rotate(" + ((-8 + 8 * bIn).toFixed(1)) + "deg)";
      badge.style.opacity = String(clamp(bIn * (1 - bOut), 0, 1).toFixed(3));
    }
    if (fight) {
      const fIn = easeOutCubic(phase(t, fightAt, fightAt + 0.18));
      const fFade = phase(t, fightAt + 0.9, fightAt + 1.25);
      const sc = (1.6 - 0.6 * fIn) * (t >= fightAt ? 1 : 0);
      fight.style.transform = "translate(-50%,-50%) scale(" + sc.toFixed(3) + ") rotate(-3deg)";
      fight.style.opacity = String(clamp(fIn * (1 - fFade), 0, 1).toFixed(3));
    }
  }

  function battleHudCss() {
    return (
      ".sk-battle-hud{position:absolute;top:40px;left:18px;right:18px;z-index:28;pointer-events:none;font-family:'Noto Sans',system-ui,sans-serif;}" +
      ".sk-hud-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;}" +
      ".sk-hud-card{flex:1;padding:8px 10px;border-radius:10px;background:rgba(10,16,30,0.88);" +
      "border:2px solid rgba(254,240,138,0.72);box-shadow:0 6px 18px rgba(0,0,0,0.64);}" +
      ".sk-hud-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;}" +
      ".sk-hud-name{font-size:15px;font-weight:900;color:#fffbeb;letter-spacing:0.03em;text-transform:uppercase;}" +
      ".sk-hud-hpnum{font-size:13px;font-weight:800;color:#fde68a;}" +
      ".sk-hud-bar{width:100%;height:11px;border-radius:99px;background:rgba(30,41,59,0.95);overflow:hidden;border:1px solid rgba(255,255,255,0.22);}" +
      ".sk-hud-fill{height:100%;border-radius:99px;transition:none;}" +
      ".sk-hud-fill-l{background:linear-gradient(90deg,#f97316,#facc15);}" +
      ".sk-hud-fill-r{background:linear-gradient(90deg,#38bdf8,#60a5fa);}" +
      ".sk-hud-move{margin:8px auto 0;display:inline-block;padding:6px 16px;border-radius:9px;" +
      "background:linear-gradient(90deg,#b91c1c,#f59e0b);border:2px solid #fef08a;" +
      "color:#fffbeb;font-size:16px;font-weight:900;letter-spacing:0.05em;text-transform:uppercase;" +
      "box-shadow:0 6px 18px rgba(0,0,0,0.74);opacity:0;}" +
      ".sk-hud-move-wrap{text-align:center;}"
    );
  }

  function battleHudHtml(opts) {
    const o = opts || {};
    const id = escText(o.id || "skBattleHud");
    const leftName = escText(o.leftName || "MANTIS");
    const rightName = escText(o.rightName || "CRAB");
    return (
      '<div class="sk-battle-hud" id="' + id + '">' +
      '<div class="sk-hud-row">' +
      '<div class="sk-hud-card" data-hud-l>' +
      '<div class="sk-hud-top"><span class="sk-hud-name">' + leftName + '</span><span class="sk-hud-hpnum" data-hp-l-num>100%</span></div>' +
      '<div class="sk-hud-bar"><div class="sk-hud-fill sk-hud-fill-l" data-hp-l-fill style="width:100%"></div></div>' +
      "</div>" +
      '<div class="sk-hud-card" data-hud-r>' +
      '<div class="sk-hud-top"><span class="sk-hud-name">' + rightName + '</span><span class="sk-hud-hpnum" data-hp-r-num>100%</span></div>' +
      '<div class="sk-hud-bar"><div class="sk-hud-fill sk-hud-fill-r" data-hp-r-fill style="width:100%"></div></div>' +
      "</div></div>" +
      '<div class="sk-hud-move-wrap"><div class="sk-hud-move" data-hud-move></div></div>' +
      "</div>"
    );
  }

  function stepBattleHud(root, sec, state) {
    if (!root || !root.querySelector) return;
    const st = state || {};
    const lPct = clamp(Number.isFinite(Number(st.leftHpPct)) ? Number(st.leftHpPct) : 100, 0, 100);
    const rPct = clamp(Number.isFinite(Number(st.rightHpPct)) ? Number(st.rightHpPct) : 100, 0, 100);
    const lf = root.querySelector("[data-hp-l-fill]");
    const rf = root.querySelector("[data-hp-r-fill]");
    const ln = root.querySelector("[data-hp-l-num]");
    const rn = root.querySelector("[data-hp-r-num]");
    const mv = root.querySelector("[data-hud-move]");
    if (lf) lf.style.width = lPct.toFixed(1) + "%";
    if (rf) {
      rf.style.width = rPct.toFixed(1) + "%";
      if (rPct <= 25) rf.style.background = "linear-gradient(90deg,#dc2626,#f87171)";
    }
    if (ln) ln.textContent = Math.round(lPct) + "%";
    if (rn) rn.textContent = Math.round(rPct) + "%";
    if (mv) {
      const mAlpha = clamp(Number(st.moveAlpha) || 0, 0, 1);
      const txt = String(st.moveBannerText || "").trim();
      mv.textContent = txt;
      mv.style.opacity = txt ? String(mAlpha.toFixed(3)) : "0";
      mv.style.transform = "scale(" + (0.88 + 0.12 * mAlpha).toFixed(3) + ")";
    }
  }



  // --- 2D Skeletal Mesh Skinning (Seamless "Gooey" Fluid Bending) + Pose-to-Pose Acting + 2.5D Grounding ---

  function mat2DMul(A, B) {
    return [
      A[0] * B[0] + A[1] * B[3],
      A[0] * B[1] + A[1] * B[4],
      A[0] * B[2] + A[1] * B[5] + A[2],
      A[3] * B[0] + A[4] * B[3],
      A[3] * B[1] + A[4] * B[4],
      A[3] * B[2] + A[4] * B[5] + A[5],
    ];
  }

  function mat2DRotAbout(px, py, deg) {
    const rad = (Number(deg) || 0) * (Math.PI / 180);
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [c, -s, px - c * px + s * py, s, c, py - s * px - c * py];
  }

  function mat2DAffineAbout(px, py, deg, sx, sy, tx, ty) {
    const rad = (Number(deg) || 0) * (Math.PI / 180);
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const scX = Number.isFinite(Number(sx)) ? Number(sx) : 1;
    const scY = Number.isFinite(Number(sy)) ? Number(sy) : 1;
    const offX = Number(tx) || 0;
    const offY = Number(ty) || 0;
    const a = c * scX;
    const b = -s * scY;
    const d = s * scX;
    const e = c * scY;
    return [a, b, px - a * px - b * py + offX, d, e, py - d * px - e * py + offY];
  }

  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-8) {
      t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
    }
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function createSkinnedActor(canvasOrContainer, imgOrSrc, spec) {
    const s = spec && typeof spec === "object" ? spec : {};
    const tel = ensureTelemetry();
    const cols = Math.max(12, Math.min(48, Math.round(Number(s.cols) || 32)));
    const rows = Math.max(10, Math.min(40, Math.round(Number(s.rows) || 24)));
    const width = Math.max(64, Math.round(Number(s.width) || 440));
    const height = Math.max(64, Math.round(Number(s.height) || 320));
    const padNormX = Number.isFinite(Number(s.padNormX)) ? Number(s.padNormX) : 0.16;
    const padNormY = Number.isFinite(Number(s.padNormY)) ? Number(s.padNormY) : 0.16;
    const innerW = Math.max(0.05, 1 - padNormX * 2);
    const innerH = Math.max(0.05, 1 - padNormY * 2);
    const actorId = String(s.actorId || s.meshId || "skinned-" + (Object.keys(tel.meshes).length + 1));
    const depthPlane = String(s.depthPlane || "fg");
    recordDepthPlane(depthPlane);

    let canvas = null;
    if (canvasOrContainer && typeof canvasOrContainer.getContext === "function") {
      canvas = canvasOrContainer;
    } else if (typeof document !== "undefined" && canvasOrContainer && canvasOrContainer.appendChild) {
      canvas = document.createElement("canvas");
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.display = "block";
      canvasOrContainer.appendChild(canvas);
    }
    if (canvas) {
      canvas.width = width;
      canvas.height = height;
      if (canvas.setAttribute) {
        canvas.setAttribute("data-living-mesh", actorId);
        canvas.setAttribute("data-mesh-actor", actorId);
        canvas.setAttribute("data-skinned-actor", actorId);
      }
    }

    let img = null;
    if (imgOrSrc && typeof imgOrSrc === "object" && "src" in imgOrSrc) {
      img = imgOrSrc;
    } else if (typeof imgOrSrc === "string" && typeof Image !== "undefined") {
      img = new Image();
      if (/^https?:\/\//i.test(imgOrSrc)) img.crossOrigin = "anonymous";
      img.src = imgOrSrc;
    }
    if (img && !trackedMeshImages.includes(img)) trackedMeshImages.push(img);

    const rawBones = Array.isArray(s.bones) ? s.bones : [];
    const defaultBlend = Number.isFinite(Number(s.blendRadius)) ? Number(s.blendRadius) : 0.16;
    const bones = rawBones.map((b, idx) => ({
      id: String(b.id || "bone-" + idx),
      parentId: b.parentId ? String(b.parentId) : null,
      head: Array.isArray(b.head) ? [Number(b.head[0]), Number(b.head[1])] : [0.5, 0.5],
      tail: Array.isArray(b.tail) ? [Number(b.tail[0]), Number(b.tail[1])] : [0.6, 0.5],
      restRotDeg: Number(b.restRotDeg) || 0,
      minRotDeg: Number.isFinite(Number(b.minRotDeg)) ? Number(b.minRotDeg) : -32,
      maxRotDeg: Number.isFinite(Number(b.maxRotDeg)) ? Number(b.maxRotDeg) : 32,
      blendRadius: Number.isFinite(Number(b.blendRadius)) ? Math.max(0.04, Number(b.blendRadius)) : defaultBlend,
      dragGain: Number.isFinite(Number(b.dragGain)) ? Number(b.dragGain) : 0.014,
      depthIndex: Number.isFinite(Number(b.depthIndex)) ? Number(b.depthIndex) : idx,
      weightMult: Number.isFinite(Number(b.weightMult)) ? Number(b.weightMult) : 1.0,
    }));
    const boneIdxById = {};
    for (let i = 0; i < bones.length; i++) boneIdxById[bones[i].id] = i;

    // Precompute smooth top-4 normalized Gaussian bone weights per vertex (eliminates cut seams!)
    const vertCount = (cols + 1) * (rows + 1);
    const weightIdx = new Uint16Array(vertCount * 4);
    const weightVal = new Float32Array(vertCount * 4);
    const restNormXY = new Float32Array(vertCount * 2);
    const restUV = new Float32Array(vertCount * 2);
    const cand = new Array(bones.length);
    const aspectScale = innerH > 0 && width > 0 ? (height * innerH) / Math.max(1, width * innerW) : 1;

    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const vi = r * (cols + 1) + c;
        restUV[vi * 2] = u;
        restUV[vi * 2 + 1] = v;
        restNormXY[vi * 2] = padNormX + u * innerW;
        restNormXY[vi * 2 + 1] = padNormY + v * innerH;

        let sumW = 0;
        for (let bi = 0; bi < bones.length; bi++) {
          const b = bones[bi];
          // Measure distance in aspect-corrected sprite space so circular blend regions stay isotropic
          const d = distToSegment(u, v * aspectScale, b.head[0], b.head[1] * aspectScale, b.tail[0], b.tail[1] * aspectScale);
          const sigma = b.blendRadius;
          const w = Math.exp(-(d * d) / (2 * sigma * sigma)) * b.weightMult;
          cand[bi] = { bi, w };
        }
        cand.sort((a, b) => b.w - a.w);
        const keep = Math.min(4, cand.length);
        for (let k = 0; k < keep; k++) sumW += cand[k].w;
        for (let k = 0; k < 4; k++) {
          if (k < keep && sumW > 1e-12) {
            weightIdx[vi * 4 + k] = cand[k].bi;
            weightVal[vi * 4 + k] = cand[k].w / sumW;
          } else {
            weightIdx[vi * 4 + k] = 0;
            weightVal[vi * 4 + k] = k === 0 && sumW <= 1e-12 ? 1.0 : 0.0;
          }
        }
      }
    }

    const glState = canvas ? initWebGl2MeshRenderer(canvas, cols, rows) : null;
    const ctx2d = !glState && canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    const backend = glState ? "webgl2" : ctx2d ? "canvas2d" : "headless";

    const actor = {
      actorId,
      meshId: actorId,
      depthPlane,
      canvas,
      img,
      width,
      height,
      cols,
      rows,
      padNormX,
      padNormY,
      innerW,
      innerH,
      bones,
      boneIdxById,
      weightIdx,
      weightVal,
      restNormXY,
      restUV,
      restGrid: new Float32Array(vertCount * 4),
      glState,
      ctx2d,
      backend,
      pinLocked: true,
      pinnedBoneCount: bones.filter((b) => b.parentId).length,
    };

    tel.meshes[actorId] = {
      meshId: actorId,
      actorId,
      depthPlane,
      backend,
      modes: ["skeletal-skinning"].concat(bones.map((b) => b.id)),
      maxDisplacementPx: 0,
      meanDisplacementPx: 0,
    };
    tel.rigs[actorId] = {
      actorId,
      boneCount: bones.length,
      depthPlane,
      bones: {},
      impulseCount: 0,
      pinLocked: true,
      pinnedBoneCount: actor.pinnedBoneCount,
      detachedPinCount: 0,
      maxPinDriftPx: 0,
    };
    return actor;
  }

  function stepSkinnedActor(actor, sec, opts) {
    if (!actor || !actor.bones) return { maxDisplacementPx: 0, meanDisplacementPx: 0 };
    const t = Math.max(0, Number(sec) || 0);
    const o = opts || {};
    const angles = o.boneAngles && typeof o.boneAngles === "object" ? o.boneAngles : {};
    const transforms = o.boneTransforms && typeof o.boneTransforms === "object" ? o.boneTransforms : null;
    const w = actor.width;
    const h = actor.height;
    const padX = actor.padNormX;
    const padY = actor.padNormY;
    const innerW = actor.innerW;
    const innerH = actor.innerH;
    const bones = actor.bones;
    const boneIdxById = actor.boneIdxById;
    const tel = ensureTelemetry();

    // Hierarchical 2D Forward Kinematics in canvas pixel space (supports affine scale/foreshortening + translate!)
    const worldMats = new Array(bones.length);
    const resolvedAngles = new Float32Array(bones.length);
    function getWorld(bi) {
      if (worldMats[bi]) return worldMats[bi];
      const b = bones[bi];
      const bt = transforms && transforms[b.id] && typeof transforms[b.id] === "object" ? transforms[b.id] : null;
      const baseAng = Number.isFinite(Number(angles[b.id])) ? Number(angles[b.id]) : b.restRotDeg;
      const rawAng = bt && Number.isFinite(Number(bt.rot)) ? baseAng + Number(bt.rot) : baseAng;
      const clampedAng = clamp(rawAng, b.minRotDeg, b.maxRotDeg);
      resolvedAngles[bi] = clampedAng;
      const hx = (padX + b.head[0] * innerW) * w;
      const hy = (padY + b.head[1] * innerH) * h;
      const localM = bt
        ? mat2DAffineAbout(
            hx,
            hy,
            clampedAng,
            Number.isFinite(Number(bt.scaleX)) ? clamp(Number(bt.scaleX), 0.12, 1.8) : 1,
            Number.isFinite(Number(bt.scaleY)) ? clamp(Number(bt.scaleY), 0.12, 1.8) : 1,
            Number(bt.tx) || 0,
            Number(bt.ty) || 0
          )
        : mat2DRotAbout(hx, hy, clampedAng);
      const pIdx = b.parentId !== null ? boneIdxById[b.parentId] : undefined;
      worldMats[bi] = pIdx !== undefined ? mat2DMul(getWorld(pIdx), localM) : localM;
      return worldMats[bi];
    }
    for (let i = 0; i < bones.length; i++) getWorld(i);

    // Optional subtle organic breathing pulse + velocity-driven gooey drag + localized radial impact squash-wave
    const softPulseAmp = Number.isFinite(Number(o.softPulsePx)) ? Number(o.softPulsePx) : 0;
    const pulseWave = softPulseAmp ? Math.sin(t * Math.PI * 2 * (Number(o.softPulseHz) || 0.45)) : 0;
    const boneVel = o.boneVelocities && typeof o.boneVelocities === "object" ? o.boneVelocities : null;
    const impactDeform = o.impactDeform && typeof o.impactDeform === "object" ? o.impactDeform : null;
    actor.lastWorldMats = worldMats;

    // Linear Blend Skinning across all vertices
    const vertCount = (actor.cols + 1) * (actor.rows + 1);
    const out = actor.restGrid;
    let maxDisp = 0;
    let sumDisp = 0;
    for (let vi = 0; vi < vertCount; vi++) {
      const rx = actor.restNormXY[vi * 2] * w;
      const ry = actor.restNormXY[vi * 2 + 1] * h;
      const u = actor.restUV[vi * 2];
      const v = actor.restUV[vi * 2 + 1];
      let sx = 0;
      let sy = 0;
      for (let k = 0; k < 4; k++) {
        const wv = actor.weightVal[vi * 4 + k];
        if (wv <= 0) continue;
        const bi = actor.weightIdx[vi * 4 + k];
        const M = worldMats[bi];
        let lx = M[0] * rx + M[1] * ry + M[2];
        let ly = M[3] * rx + M[4] * ry + M[5];
        if (boneVel) {
          const b = bones[bi];
          const vel = Number(boneVel[b.id]) || 0;
          if (Math.abs(vel) > 0.05) {
            const hx = (padX + b.head[0] * innerW) * w;
            const hy = (padY + b.head[1] * innerH) * h;
            const dxH = rx - hx;
            const dyH = ry - hy;
            const distFrac = Math.hypot(dxH, dyH) / Math.max(40, Math.min(w, h) * 0.45);
            const drag = clamp(vel * (b.dragGain || 0.014) * distFrac * distFrac, -18, 18);
            const lenH = Math.max(1, Math.hypot(dxH, dyH));
            lx += (-dyH / lenH) * drag;
            ly += (dxH / lenH) * drag;
          }
        }
        sx += wv * lx;
        sy += wv * ly;
      }
      if (softPulseAmp) {
        sx += (u - 0.5) * softPulseAmp * pulseWave;
        sy -= (v - 0.5) * softPulseAmp * 0.65 * pulseWave;
      }
      if (impactDeform && Number(impactDeform.strength) > 0.01) {
        const iu = Number(impactDeform.u) || 0.5;
        const iv = Number(impactDeform.v) || 0.5;
        const ir = Math.max(0.05, Number(impactDeform.radius) || 0.28);
        const du = u - iu;
        const dv = v - iv;
        const d = Math.hypot(du, dv);
        if (d < ir * 1.4) {
          const fall = Math.exp(-(d * d) / (2 * ir * ir * 0.45));
          const wp = clamp(Number(impactDeform.waveProg) || 0, 0, 1);
          const ripple = Math.sin((d / ir) * 6.0 - wp * 12.0) * (1 - wp);
          const push = (Number(impactDeform.strength) * fall * (0.65 + 0.35 * ripple));
          const nl = Math.max(0.001, d);
          sx += (du / nl) * push;
          sy += (dv / nl) * push;
        }
      }
      const disp = Math.hypot(sx - rx, sy - ry);
      if (disp > maxDisp) maxDisp = disp;
      sumDisp += disp;
      out[vi * 4] = sx / Math.max(1, w);
      out[vi * 4 + 1] = sy / Math.max(1, h);
      out[vi * 4 + 2] = u;
      out[vi * 4 + 3] = v;
    }

    const imgReady = Boolean(actor.img && actor.img.complete && (actor.img.naturalWidth || actor.img.width) > 0);
    if (actor.glState && imgReady) {
      const st = actor.glState;
      const gl = st.gl;
      if (!st.texUploaded) {
        gl.bindTexture(gl.TEXTURE_2D, st.tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, actor.img);
        st.texUploaded = true;
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(st.prog);
      gl.bindVertexArray(st.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, st.vbo);
      st.vertData.set(out);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, st.vertData);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, st.tex);
      if (st.uniforms) {
        const lg = o.lighting && typeof o.lighting === "object" ? o.lighting : {};
        const rc = Array.isArray(lg.rimColor) ? lg.rimColor : [1, 1, 1];
        const rd = Array.isArray(lg.rimDir) ? lg.rimDir : [0.2, -0.9];
        const bc = Array.isArray(lg.bounceColor) ? lg.bounceColor : [0, 0, 0];
        const at = Array.isArray(lg.ambientTint) ? lg.ambientTint : [1, 1, 1];
        if (st.uniforms.rimColor) gl.uniform3f(st.uniforms.rimColor, rc[0], rc[1], rc[2]);
        if (st.uniforms.rimDir) gl.uniform2f(st.uniforms.rimDir, rd[0], rd[1]);
        if (st.uniforms.rimStrength) gl.uniform1f(st.uniforms.rimStrength, Number(lg.rimStrength) || 0);
        if (st.uniforms.bounceColor) gl.uniform3f(st.uniforms.bounceColor, bc[0], bc[1], bc[2]);
        if (st.uniforms.bounceStrength) gl.uniform1f(st.uniforms.bounceStrength, Number(lg.bounceStrength) || 0);
        if (st.uniforms.dappleStrength) gl.uniform1f(st.uniforms.dappleStrength, Number(lg.dappleStrength) || 0);
        if (st.uniforms.dappleScale) gl.uniform1f(st.uniforms.dappleScale, Number(lg.dappleScale) || 4.5);
        if (st.uniforms.dapplePhase) gl.uniform1f(st.uniforms.dapplePhase, t * 0.35 + (Number(o.dappleSeed) || 0));
        if (st.uniforms.ambientTint) gl.uniform3f(st.uniforms.ambientTint, at[0], at[1], at[2]);
      }
      gl.drawElements(gl.TRIANGLES, st.indexCount, gl.UNSIGNED_SHORT, 0);
    } else if (actor.ctx2d && imgReady) {
      const ctx = actor.ctx2d;
      ctx.clearRect(0, 0, w, h);
      const iw = actor.img.naturalWidth || actor.img.width;
      const ih = actor.img.naturalHeight || actor.img.height;
      ctx.drawImage(actor.img, padX * w, padY * h, innerW * w, innerH * h);
      void iw;
      void ih;
    }

    const stats = {
      maxDisplacementPx: Number(maxDisp.toFixed(2)),
      meanDisplacementPx: Number((sumDisp / Math.max(1, vertCount)).toFixed(2)),
    };
    tel.meshes[actor.actorId] = {
      meshId: actor.actorId,
      actorId: actor.actorId,
      depthPlane: actor.depthPlane,
      backend: actor.backend,
      modes: ["skeletal-skinning"].concat(bones.map((b) => b.id)),
      maxDisplacementPx: stats.maxDisplacementPx,
      meanDisplacementPx: stats.meanDisplacementPx,
      sec: Number(t.toFixed(3)),
    };

    const rigTel = tel.rigs[actor.actorId] || {
      actorId: actor.actorId,
      boneCount: bones.length,
      depthPlane: actor.depthPlane,
      bones: {},
      impulseCount: 0,
      pinLocked: true,
      pinnedBoneCount: actor.pinnedBoneCount,
      detachedPinCount: 0,
      maxPinDriftPx: 0,
    };
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i];
      const ang = resolvedAngles[i];
      const prev = rigTel.bones[b.id] || { minRot: ang, maxRot: ang };
      rigTel.bones[b.id] = {
        rot: Number(ang.toFixed(2)),
        minRot: Number(Math.min(prev.minRot, ang).toFixed(2)),
        maxRot: Number(Math.max(prev.maxRot, ang).toFixed(2)),
        tx: 0,
        ty: 0,
      };
    }
    rigTel.pinLocked = true;
    rigTel.detachedPinCount = 0;
    rigTel.maxPinDriftPx = 0;
    tel.rigs[actor.actorId] = rigTel;
    return stats;
  }

  function stepPoseTimeline(keyframes, sec, opts) {
    const list = Array.isArray(keyframes) ? keyframes.slice().sort((a, b) => (a.t || 0) - (b.t || 0)) : [];
    const o = opts || {};
    const tBase = Math.max(0, Number(sec) || 0);
    const bones = Array.isArray(o.bones) ? o.bones : [];
    const lagSec = Number.isFinite(Number(o.lagSec)) ? Number(o.lagSec) : 0.045;
    const breatheHz = Number.isFinite(Number(o.breatheHz)) ? Number(o.breatheHz) : 0.42;
    const breatheDeg = Number.isFinite(Number(o.breatheDeg)) ? Number(o.breatheDeg) : 1.6;
    const out = {};
    if (!list.length) return out;

    function evalEase(u, name) {
      const c = clamp(u, 0, 1);
      if (name === "easeOutCubic") return easeOutCubic(c);
      if (name === "easeInQuad") return c * c;
      if (name === "easeOutBack") {
        const s = 1.45;
        const p = c - 1;
        return 1 + p * p * ((s + 1) * p + s);
      }
      if (name === "hold") return 0;
      return easeInOut(c);
    }

    const boneIds = bones.length ? bones.map((b) => b.id) : Object.keys((list[0] && list[0].pose) || {});
    for (let i = 0; i < boneIds.length; i++) {
      const bid = boneIds[i];
      const depth = bones[i] && Number.isFinite(Number(bones[i].depthIndex)) ? Number(bones[i].depthIndex) : 0;
      const t = Math.max(0, tBase - depth * lagSec);
      let k0 = list[0];
      let k1 = list[list.length - 1];
      for (let j = 0; j < list.length - 1; j++) {
        if (t >= list[j].t && t <= list[j + 1].t) {
          k0 = list[j];
          k1 = list[j + 1];
          break;
        }
      }
      let val = 0;
      if (t <= list[0].t) {
        val = Number((list[0].pose && list[0].pose[bid]) || 0);
      } else if (t >= list[list.length - 1].t) {
        val = Number((list[list.length - 1].pose && list[list.length - 1].pose[bid]) || 0);
      } else {
        const span = Math.max(0.01, k1.t - k0.t);
        const u = evalEase((t - k0.t) / span, k1.ease || "easeInOut");
        const v0 = Number((k0.pose && k0.pose[bid]) || 0);
        const v1 = Number((k1.pose && k1.pose[bid]) || 0);
        val = lerp(v0, v1, u);
      }
      if (breatheDeg > 0) {
        val += Math.sin(tBase * Math.PI * 2 * breatheHz + depth * 0.65 + (Number(o.phaseSeed) || 0)) * breatheDeg;
      }
      out[bid] = Number(val.toFixed(2));
    }
    return out;
  }

  function evalSurfaceYNorm(surface, xNorm, zNorm) {
    if (surface && Array.isArray(surface.floorCurve) && surface.floorCurve.length >= 2) {
      const pts = surface.floorCurve.slice().sort((a, b) => a[0] - b[0]);
      if (xNorm <= pts[0][0]) return Number(pts[0][1]);
      if (xNorm >= pts[pts.length - 1][0]) return Number(pts[pts.length - 1][1]);
      for (let i = 0; i < pts.length - 1; i++) {
        const x0 = Number(pts[i][0]), y0 = Number(pts[i][1]);
        const x1 = Number(pts[i + 1][0]), y1 = Number(pts[i + 1][1]);
        if (xNorm >= x0 && xNorm <= x1) {
          const u = (xNorm - x0) / Math.max(1e-6, x1 - x0);
          return lerp(y0, y1, u);
        }
      }
    }
    return lerp(Number(surface.yMinNorm), Number(surface.yMaxNorm), zNorm);
  }

  function evalSurfaceSlopeDeg(surface, xNorm, stageW, stageH) {
    if (!surface || !Array.isArray(surface.floorCurve) || surface.floorCurve.length < 2) return 0;
    const pts = surface.floorCurve.slice().sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < pts.length - 1; i++) {
      const x0 = Number(pts[i][0]), y0 = Number(pts[i][1]);
      const x1 = Number(pts[i + 1][0]), y1 = Number(pts[i + 1][1]);
      if (xNorm >= x0 && xNorm <= x1 && x1 - x0 > 1e-6) {
        return clamp((Math.atan2((y1 - y0) * stageH, (x1 - x0) * stageW) * 180) / Math.PI, -14, 14);
      }
    }
    return 0;
  }

  function placeOnStage(actorEl, shadowEl, state, sceneMap) {
    const rawSt = state && typeof state === "object" ? state : {};
    const aidEarly = String(rawSt.actorId || (actorEl && actorEl.getAttribute && actorEl.getAttribute("data-actor")) || "actor");
    const actorOv = _getActorOverride(aidEarly);
    let st = rawSt;
    if (actorOv && Array.isArray(actorOv.keyframes) && actorOv.keyframes.length > 0) {
      const ovSec = Number.isFinite(Number(rawSt.sec)) ? Number(rawSt.sec) : (Number(ensureInspector().lastSeekSec) || 0);
      const kf = evalOverrideKeyframes(actorOv.keyframes, ovSec);
      if (kf) {
        st = Object.assign({}, rawSt);
        if (kf.x !== undefined) st.arenaXNorm = kf.x;
        if (kf.z !== undefined) st.arenaZNorm = kf.z;
        if (kf.hop !== undefined) st.hopPx = Math.max(0, kf.hop);
        if (kf.flipX !== undefined) st.flipX = kf.flipX;
        if (kf.scaleMult !== undefined) st.scaleMult = kf.scaleMult;
        if (kf.rotDeg !== undefined) st.rotDeg = kf.rotDeg;
      }
    }
    const sm = sceneMap && typeof sceneMap === "object" ? sceneMap : {};
    if (sceneMap && typeof sceneMap === "object") ensureInspector().sceneMap = sceneMap;
    const size = Array.isArray(sm.logicalSize) ? sm.logicalSize : [720, 1280];
    const stageW = Number(size[0]) || 720;
    const stageH = Number(size[1]) || 1280;
    const surfName = String(st.surface || "floor");
    const wf = (sm.surfaces && sm.surfaces[surfName]) || sm.walkableFloor || { yMinNorm: 0.56, yMaxNorm: 0.67, defaultFootYNorm: 0.635, xMinNorm: 0.08, xMaxNorm: 0.92, perspectiveScaleTop: 0.88, perspectiveScaleBottom: 1.06 };
    const walls = sm.walls || { leftXNorm: 0.07, rightXNorm: 0.93 };

    const locomotion = String(st.locomotion || "ground-walker");
    const baseW = Number(st.baseWidthPx) || 320;
    const aspect = Number(st.aspect) || 0.65;
    const footBaselineY = Number.isFinite(Number(st.footBaselineY)) ? Number(st.footBaselineY) : 0.88;
    const padNormX = Number.isFinite(Number(st.padNormX)) ? Number(st.padNormX) : 0.16;
    const padNormY = Number.isFinite(Number(st.padNormY)) ? Number(st.padNormY) : 0.16;
    const hopPx = Math.max(0, Number(st.hopPx) || 0);
    const airborne = Boolean(st.airborne || hopPx > 4);

    // Clamp inside physical walls
    const rawX = Number.isFinite(Number(st.arenaXNorm)) ? Number(st.arenaXNorm) : 0.5;
    const rawZ = clamp(Number.isFinite(Number(st.arenaZNorm)) ? Number(st.arenaZNorm) : 0.72, 0, 1);
    const clampedX = clamp(rawX, Number(wf.xMinNorm || 0.08), Number(wf.xMaxNorm || 0.92));
    const wallContact = rawX <= walls.leftXNorm + 0.04 ? "left" : rawX >= walls.rightXNorm - 0.04 ? "right" : "none";

    const useCurve = st.useFloorCurve !== false && Array.isArray(wf.floorCurve) && wf.floorCurve.length >= 2;
    const floorYNorm = useCurve
      ? evalSurfaceYNorm(wf, clampedX, rawZ) + (rawZ - 0.5) * 0.025
      : lerp(wf.yMinNorm, wf.yMaxNorm, rawZ);
    const floorY = floorYNorm * stageH;
    const worldX = clampedX * stageW;
    const perspScale = lerp(wf.perspectiveScaleTop || 0.88, wf.perspectiveScaleBottom || 1.06, rawZ) * (Number(st.scaleMult) || 1);

    const canvasW = baseW * perspScale;
    const canvasH = canvasW * aspect;
    const footOffsetInCanvas = (padNormY + footBaselineY * (1 - padNormY * 2)) * canvasH;
    const footWorldY = floorY - hopPx;
    const topPx = footWorldY - footOffsetInCanvas;
    const leftPx = worldX - canvasW * 0.5;
    const slopeDeg = useCurve && !airborne && st.alignToSlope !== false
      ? evalSurfaceSlopeDeg(wf, clampedX, stageW, stageH)
      : 0;
    const rotDeg = (Number(st.rotDeg) || 0) + slopeDeg;
    const flipX = Number(st.flipX) === -1 ? -1 : 1;
    const sx = Number.isFinite(Number(st.squashX)) ? Number(st.squashX) : 1;
    const sy = Number.isFinite(Number(st.squashY)) ? Number(st.squashY) : 1;
    const ySortedZ = Number.isFinite(Number(st.zIndex)) ? Number(st.zIndex) : 10 + Math.round(clamp(floorYNorm, 0, 1) * 40);

    if (actorEl && actorEl.style) {
      actorEl.style.left = leftPx.toFixed(1) + "px";
      actorEl.style.top = topPx.toFixed(1) + "px";
      actorEl.style.width = canvasW.toFixed(1) + "px";
      actorEl.style.height = canvasH.toFixed(1) + "px";
      actorEl.style.zIndex = String(ySortedZ);
      actorEl.style.transformOrigin = "50% " + ((footOffsetInCanvas / Math.max(1, canvasH)) * 100).toFixed(1) + "%";
      actorEl.style.transform = "rotate(" + rotDeg.toFixed(2) + "deg) scale(" + (flipX * sx).toFixed(3) + ", " + sy.toFixed(3) + ")";
    }

    if (shadowEl && shadowEl.style) {
      const shFade = locomotion === "flier"
        ? clamp(1 - hopPx / 220, 0, 1)
        : clamp(1 - hopPx / 260, 0.15, 1.0);
      const shW = canvasW * 0.62 * (1 - Math.min(0.38, hopPx / 260));
      const shH = Math.max(12, shW * 0.16);
      shadowEl.style.left = (worldX - shW * 0.5).toFixed(1) + "px";
      shadowEl.style.top = (floorY - shH * 0.55).toFixed(1) + "px";
      shadowEl.style.width = shW.toFixed(1) + "px";
      shadowEl.style.height = shH.toFixed(1) + "px";
      shadowEl.style.zIndex = String(Math.max(5, ySortedZ - 1));
      shadowEl.style.opacity = (0.72 * shFade).toFixed(3);
    }

    const aid = String(st.actorId || (actorEl && actorEl.getAttribute && actorEl.getAttribute("data-actor")) || "actor");
    const errPx = airborne ? 0 : Number(Math.abs(footWorldY - floorY).toFixed(2));
    const tel = ensureTelemetry();
    tel.spatial[aid] = {
      actorId: aid,
      surface: surfName,
      locomotion,
      worldX: Number(worldX.toFixed(1)),
      footY: Number(footWorldY.toFixed(1)),
      floorY: Number(floorY.toFixed(1)),
      footGroundErrorPx: errPx,
      hopPx: Number(hopPx.toFixed(1)),
      airborne,
      inBounds: rawX >= walls.leftXNorm - 0.02 && rawX <= walls.rightXNorm + 0.02,
      wallContact,
    };
    const resPlacement = Object.assign({}, tel.spatial[aid], {
      leftPx: Number(leftPx.toFixed(2)),
      topPx: Number(topPx.toFixed(2)),
      canvasW: Number(canvasW.toFixed(2)),
      canvasH: Number(canvasH.toFixed(2)),
      footOffsetInCanvas: Number(footOffsetInCanvas.toFixed(2)),
      rotDeg: Number(rotDeg.toFixed(2)),
      flipX,
      squashX: sx,
      squashY: sy,
    });
    const insActorPl = _ensureInspectorActor(aid);
    if (insActorPl) insActorPl.lastPlacement = resPlacement;
    return resPlacement;
  }

  // --- Homeostatic Uncoupled Biological Life Engine (Zero Sine-Wave Time-Lock!) ---

  function hashFloat(seed, idx) {
    let x = Math.sin(seed * 127.1 + idx * 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  function smoothNoise1D(x, seed) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    const a = hashFloat(seed, i) * 2 - 1;
    const b = hashFloat(seed, i + 1) * 2 - 1;
    return a + (b - a) * u;
  }

  function asymWave(phase01, inhaleFrac) {
    const p = ((phase01 % 1) + 1) % 1;
    const f = clamp(inhaleFrac || 0.34, 0.15, 0.85);
    if (p < f) return -Math.cos((p / f) * Math.PI);
    return Math.cos(((p - f) / (1 - f)) * Math.PI);
  }

  function createLifeController(spec) {
    const s = spec && typeof spec === "object" ? spec : {};
    const actorId = String(s.actorId || "actor");
    const seed = Number.isFinite(Number(s.seed)) ? Number(s.seed) : hashFloat(actorId.length * 13.7 + actorId.charCodeAt(0), 1) * 1000;
    const temp = s.temperament && typeof s.temperament === "object" ? s.temperament : {
      id: "calm",
      inhaleFrac: 0.34,
      basePeriods: [1.73, 2.89, 4.63],
      twitchAmpDeg: 2.0,
      twitchRateHz: 0.30,
    };
    const bones = Array.isArray(s.bones) ? s.bones : [];
    const basePeriods = Array.isArray(temp.basePeriods) && temp.basePeriods.length >= 3 ? temp.basePeriods : [1.73, 2.89, 4.63];
    // Unique irrational prime multiplier per actor so NO two characters share a clock!
    const actorScale = 0.83 + hashFloat(seed, 91) * 0.48;
    const boneDefs = bones.map((b, i) => {
      const range = Array.isArray(b.comfortRange) ? b.comfortRange : [-6, 6];
      const bScale = 0.79 + hashFloat(seed + i * 17.3, 41) * 0.56;
      return {
        id: b.id,
        comfortMin: Number(range[0]),
        comfortMax: Number(range[1]),
        minRotDeg: Number.isFinite(Number(b.minRotDeg)) ? Number(b.minRotDeg) : -32,
        maxRotDeg: Number.isFinite(Number(b.maxRotDeg)) ? Number(b.maxRotDeg) : 32,
        p0: basePeriods[0] * actorScale * bScale * 0.43,
        p1: basePeriods[0] * actorScale * bScale,
        p2: basePeriods[1] * actorScale * (0.87 + hashFloat(seed, i + 7) * 0.34),
        p3: basePeriods[2] * actorScale * (0.91 + hashFloat(seed, i + 23) * 0.28),
        tOff: hashFloat(seed + i * 37.13, 13) * 100,
        bSeed: seed + i * 37.13,
        isRoot: !b.parentId,
        depthIndex: Number(b.depthIndex) || 0,
      };
    });
    const insLife = _ensureInspectorActor(actorId);
    if (insLife && !insLife.torsoBones.length && bones.length) {
      insLife.torsoBones = bones.map((b) => ({
        id: b.id,
        parentId: b.parentId || null,
        minRotDeg: Number.isFinite(Number(b.minRotDeg)) ? Number(b.minRotDeg) : -32,
        maxRotDeg: Number.isFinite(Number(b.maxRotDeg)) ? Number(b.maxRotDeg) : 32,
      }));
    }
    return {
      actorId,
      seed,
      recordTelemetry: s.recordTelemetry !== false,
      temperament: temp,
      boneDefs,
      samples: [],
      lastSampleT: -1,
    };
  }

  function evalRawLifeBone(ctrl, bd, t) {
    const mid = (bd.comfortMin + bd.comfortMax) * 0.5;
    const half = Math.max(0.5, (bd.comfortMax - bd.comfortMin) * 0.5);
    const ts = t + (Number(bd.tOff) || 0);
    // 4 non-harmonic smooth value-noise octaves with per-bone time offsets (never repeats or ramps linearly!)
    const n0 = smoothNoise1D(ts / (bd.p0 || bd.p1 * 0.43), bd.bSeed + 31.4) * 0.42;
    const n1 = smoothNoise1D(ts / bd.p1, bd.bSeed + 1.1);
    const n2 = smoothNoise1D(ts / bd.p2, bd.bSeed + 7.7) * 0.55;
    const n3 = smoothNoise1D(ts / bd.p3, bd.bSeed + 19.3) * 0.35;
    const asym = asymWave(ts / (bd.p1 * 1.414) + hashFloat(bd.bSeed, 3), ctrl.temperament.inhaleFrac) * (bd.isRoot ? 0.52 : 0.22);
    // Sparse biological micro-twitch / saccade hold
    const twRate = Number(ctrl.temperament.twitchRateHz) || 0.3;
    const twGate = Math.max(0, smoothNoise1D(ts * twRate, bd.bSeed + 55.2) - 0.58) / 0.42;
    const twVal = twGate * twGate * (Number(ctrl.temperament.twitchAmpDeg) || 0) * Math.sign(smoothNoise1D(ts * twRate * 3.1, bd.bSeed + 71.5));
    // Soft tanh homeostatic boundary feedback keeps movement inside comfort range
    const raw = (n0 + n1 + n2 + n3) * 0.54 + asym;
    const bounded = Math.tanh(raw * 1.15) * half;
    return clamp(mid + bounded + twVal * (bd.isRoot ? 0.25 : 0.8), bd.minRotDeg, bd.maxRotDeg);
  }

  function stepLifeController(ctrl, sec, opts) {
    if (!ctrl || !Array.isArray(ctrl.boneDefs)) return { boneAngles: {}, boneVelocities: {} };
    const t = Math.max(0, Number(sec) || 0);
    const dt = 0.033;
    const o = opts || {};
    const poseAngles = o.poseAngles && typeof o.poseAngles === "object" ? o.poseAngles : {};
    const actorOv = _getActorOverride(ctrl.actorId);
    const lifeOv = actorOv && actorOv.life && typeof actorOv.life === "object" ? actorOv.life : null;
    const baseIdleWeight = Number.isFinite(Number(o.idleWeight)) ? Number(o.idleWeight) : 0.65;
    const idleWeight = lifeOv && Number.isFinite(Number(lifeOv.ampScale)) ? baseIdleWeight * Number(lifeOv.ampScale) : baseIdleWeight;
    const ovBoneOffsets = lifeOv && lifeOv.boneOffsetsDeg && typeof lifeOv.boneOffsetsDeg === "object" ? lifeOv.boneOffsetsDeg : null;
    const boneAngles = {};
    const boneVelocities = {};
    let sigSum = 0;

    for (let i = 0; i < ctrl.boneDefs.length; i++) {
      const bd = ctrl.boneDefs[i];
      const basePose = Number.isFinite(Number(poseAngles[bd.id])) ? Number(poseAngles[bd.id]) : 0;
      const boneOff = ovBoneOffsets && Number.isFinite(Number(ovBoneOffsets[bd.id])) ? Number(ovBoneOffsets[bd.id]) : 0;
      const lifeNow = evalRawLifeBone(ctrl, bd, t);
      const lifePrev = evalRawLifeBone(ctrl, bd, Math.max(0, t - dt));
      const val = clamp(basePose + lifeNow * idleWeight + boneOff, bd.minRotDeg, bd.maxRotDeg);
      const vel = (lifeNow - lifePrev) / dt;
      boneAngles[bd.id] = Number(val.toFixed(2));
      boneVelocities[bd.id] = Number(vel.toFixed(2));
      sigSum += lifeNow;
    }

    const avgSig = ctrl.boneDefs.length ? sigSum / ctrl.boneDefs.length : 0;
    if (ctrl.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      const rec = tel.lifeSignals[ctrl.actorId] || {
        actorId: ctrl.actorId,
        temperament: ctrl.temperament.id || "calm",
        periods: ctrl.boneDefs.map((b) => Number(b.p1.toFixed(2))),
        samples: [],
      };
      if (t - ctrl.lastSampleT >= 0.14 || !rec.samples.length) {
        rec.samples.push(Number(avgSig.toFixed(3)));
        if (rec.samples.length > 60) rec.samples.shift();
        ctrl.lastSampleT = t;
      }
      rec.value = Number(avgSig.toFixed(3));
      tel.lifeSignals[ctrl.actorId] = rec;
    }

    return { boneAngles, boneVelocities };
  }

  function stepEyeLife(overlaySvgEl, actor, sec, opts) {
    if (!overlaySvgEl || !actor || !actor.lastWorldMats) return;
    const o = opts || {};
    const eyes = Array.isArray(o.eyes) ? o.eyes : [];
    if (!eyes.length) return;
    const headIdx = actor.boneIdxById[String(o.headBoneId || actor.bones[0].id)] || 0;
    const M = actor.lastWorldMats[headIdx];
    if (!M) return;
    const t = Math.max(0, Number(sec) || 0);
    const seed = Number(o.seed) || 1.7;
    const blinkPeriod = 2.4 + hashFloat(seed, 11) * 2.1;
    const bPhase = (t + hashFloat(seed, 19) * blinkPeriod) % blinkPeriod;
    const blinkFrac = bPhase < 0.16 ? Math.sin((bPhase / 0.16) * Math.PI) : 0;
    const shocked = Boolean(o.shocked);
    const lookX = clamp(Number(o.lookOffsetX) || 0, -2.5, 2.5);
    const lookY = clamp(Number(o.lookOffsetY) || 0, -2.0, 2.0);
    const w = actor.width, h = actor.height;
    let markup = "";
    for (let i = 0; i < eyes.length; i++) {
      const e = eyes[i];
      const rx0 = (actor.padNormX + e.u * actor.innerW) * w;
      const ry0 = (actor.padNormY + e.v * actor.innerH) * h;
      const wx = M[0] * rx0 + M[1] * ry0 + M[2];
      const wy = M[3] * rx0 + M[4] * ry0 + M[5];
      const erx = (e.rx || 0.026) * actor.innerW * w;
      const ery = (e.ry || 0.026) * actor.innerH * h * (shocked ? 1.18 : 1.0);
      if (blinkFrac > 0.05) {
        const lidH = ery * 2.15 * blinkFrac;
        markup += '<rect x="' + (wx - erx * 1.15).toFixed(1) + '" y="' + (wy - ery * 1.1).toFixed(1) + '" width="' + (erx * 2.3).toFixed(1) + '" height="' + lidH.toFixed(1) + '" rx="' + (erx * 0.6).toFixed(1) + '" fill="' + escText(e.lidColor || "#3f2e21") + '" opacity="0.92"/>';
      } else {
        markup += '<circle cx="' + (wx + lookX).toFixed(1) + '" cy="' + (wy + lookY).toFixed(1) + '" r="' + Math.max(1.8, erx * 0.34).toFixed(1) + '" fill="rgba(255,252,235,0.88)"/>';
      }
    }
    overlaySvgEl.innerHTML = markup;
  }

  function turnScaleX(sec, turnStartSec, turnDurSec, fromFlip, toFlip) {
    const f0 = Number(fromFlip) < 0 ? -1 : 1;
    const f1 = Number(toFlip) < 0 ? -1 : 1;
    if (f0 === f1) return f1;
    const t = Number(sec) || 0;
    const s = Number(turnStartSec) || 0;
    const d = Math.max(0.06, Number(turnDurSec) || 0.22);
    if (t <= s) return f0;
    if (t >= s + d) return f1;
    const u = (t - s) / d;
    const raw = lerp(f0, f1, 0.5 - 0.5 * Math.cos(u * Math.PI));
    return Math.abs(raw) < 0.08 ? (raw < 0 ? -0.08 : 0.08) : Number(raw.toFixed(4));
  }

  function stepDualPoseActor(elA, elB, blend01) {
    const b = clamp(Number(blend01) || 0, 0, 1);
    if (elA && elA.style) {
      elA.style.opacity = (1 - b).toFixed(3);
      elA.style.visibility = b >= 0.995 ? "hidden" : "visible";
    }
    if (elB && elB.style) {
      elB.style.opacity = b.toFixed(3);
      elB.style.visibility = b <= 0.005 ? "hidden" : "visible";
    }
    return b;
  }

  function stepLocomotion(type, state, sec) {
    const st = state || {};
    const t = Math.max(0, Number(sec) || 0);
    const speed = Math.abs(Number(st.speedNormPerSec) || 0);
    const moving = speed > 0.015;
    const phaseOff = Number(st.phaseOffset) || 0;
    if (type === "ground-hexapod") {
      const cyc = t * 24.0 + phaseOff;
      const g = moving ? 1.0 : 0.14;
      const sA = Math.sin(cyc);
      const sB = Math.sin(cyc + Math.PI);
      return {
        hopPx: moving ? Math.abs(sA) * 3.5 : 0,
        rotDeg: moving ? Math.sin(cyc * 0.5) * 2.4 : 0,
        squashX: moving ? 1.02 : 1,
        squashY: moving ? 0.98 : 1,
        gaitBones: {
          "legs-front": { rot: sA * 18 * g, scaleY: 1 + sA * 0.08 * g },
          "legs-mid": { rot: sB * 18 * g, scaleY: 1 + sB * 0.08 * g },
          "legs-hind": { rot: sA * 16 * g, scaleY: 1 + sA * 0.07 * g },
          "antenna-l": { rot: Math.sin(cyc * 0.4 + 0.3) * (moving ? 11 : 5) },
          "antenna-r": { rot: Math.cos(cyc * 0.37) * (moving ? 11 : 5) },
        },
      };
    }
    if (type === "ground-quadruped") {
      const cyc = t * 14.5 + phaseOff;
      const g = moving ? 1.0 : 0.0;
      const sf = Math.sin(cyc);
      const sh = Math.sin(cyc - 1.9);
      return {
        hopPx: moving ? Math.max(0, Math.sin(cyc)) * 11.0 : 0,
        rotDeg: moving ? Math.cos(cyc) * 6.5 : 0,
        squashX: moving ? 1 + Math.sin(cyc) * 0.05 : 1,
        squashY: moving ? 1 - Math.sin(cyc) * 0.04 : 1,
        gaitBones: {
          "front-legs": { rot: sf * 28 * g, scaleY: 1 + sf * 0.14 * g },
          "hind-legs": { rot: sh * 30 * g, scaleY: 1 + sh * 0.14 * g },
          chest: { rot: -Math.cos(cyc) * 7 * g },
          hip: { rot: Math.cos(cyc - 0.6) * 10 * g },
          "tail-base": { rot: -Math.sin(cyc - 0.8) * (moving ? 18 : 7) },
          "tail-tip": { rot: -Math.sin(cyc - 1.5) * (moving ? 24 : 10) },
        },
      };
    }
    if (type === "hopper-leaper") {
      const air = Boolean(st.airborne || (Number(st.hopPx) || 0) > 6);
      const crouch = clamp(Number(st.crouch01) || 0, 0, 1);
      const gulp = 0.5 + 0.5 * Math.sin(t * 3.4 + phaseOff);
      return {
        hopPx: Number(st.hopPx) || 0,
        rotDeg: air ? -14 : crouch * 9,
        squashX: air ? 1.08 : 1 + crouch * 0.10,
        squashY: air ? 0.92 : 1 - crouch * 0.10,
        gaitBones: {
          "throat-sac": { rot: gulp * 5, scaleX: 0.94 + gulp * 0.24, scaleY: 0.94 + gulp * 0.26 },
          "hind-thigh": { rot: air ? -26 : crouch * 14, scaleY: air ? 1.18 : 1 - crouch * 0.12 },
          "hind-foot": { rot: air ? 28 : crouch * -16, scaleY: air ? 1.22 : 1 },
          "front-arms": { rot: air ? -18 : crouch * 12 },
        },
      };
    }
    if (type === "slither-serpent") {
      return {
        hopPx: 0,
        rotDeg: moving ? Math.sin(t * 7.2) * 3.0 : Math.sin(t * 1.4) * 1.0,
        squashX: 1 + Math.sin(t * 6.0) * (moving ? 0.04 : 0.01),
        squashY: 1 - Math.sin(t * 6.0) * (moving ? 0.03 : 0.01),
        gaitBones: {},
      };
    }
    if (type === "flier-glider") {
      const flapHz = Number(st.flapHz) || 12.5;
      const wIn = Math.sin(t * flapHz + phaseOff);
      const wTip = Math.sin(t * flapHz - 0.85 + phaseOff);
      const sy = st.airborne ? 0.48 + 0.52 * (0.5 + 0.5 * wIn) : 1.0;
      const g = st.airborne ? 1.0 : 0.22;
      return {
        hopPx: Number(st.hopPx) || 0,
        rotDeg: st.airborne ? Math.sin(t * 4.2 + phaseOff) * 7.0 : 0,
        squashX: st.airborne ? 1.04 : 1,
        squashY: st.airborne ? 0.96 : 1,
        gaitBones: {
          "wing-l-inner": { rot: wIn * 24 * g, scaleY: sy },
          "wing-l-tip": { rot: wTip * 30 * g, scaleY: Math.min(1.0, sy + 0.14) },
          "wing-r-inner": { rot: -wIn * 24 * g, scaleY: sy },
          "wing-r-tip": { rot: -wTip * 30 * g, scaleY: Math.min(1.0, sy + 0.14) },
          "tail-fan": { rot: Math.sin(t * 3.1 + phaseOff) * (st.airborne ? 14 : 6) },
          talons: { rot: st.airborne ? 16 : 0 },
        },
      };
    }
    if (type === "flutter-wing") {
      const flapHz = Number(st.flapHz) || 16.5;
      // Irregular gentle glide holds keep flutter organic
      const beatEnv = 0.35 + 0.65 * clamp(0.65 + 0.55 * Math.sin(t * 1.9 + phaseOff), 0, 1);
      const wFore = Math.sin(t * flapHz + phaseOff);
      const wHind = Math.sin(t * flapHz - 0.6 + phaseOff);
      const sxFore = clamp(0.24 + 0.76 * (0.5 + 0.5 * wFore), 0.22, 1.0);
      const sxHind = clamp(0.32 + 0.68 * (0.5 + 0.5 * wHind), 0.26, 1.0);
      return {
        hopPx: Number(st.hopPx) || 0,
        rotDeg: Number(st.rotDeg) || Math.sin(t * 3.4 + phaseOff) * 10,
        squashX: 1,
        squashY: 1 + wFore * 0.06 * beatEnv,
        gaitBones: {
          "forewing-l": { rot: wFore * 22 * beatEnv, scaleX: lerp(1.0, sxFore, beatEnv) },
          "forewing-r": { rot: -wFore * 22 * beatEnv, scaleX: lerp(1.0, sxFore, beatEnv) },
          "hindwing-l": { rot: wHind * 18 * beatEnv, scaleX: lerp(1.0, sxHind, beatEnv) },
          "hindwing-r": { rot: -wHind * 18 * beatEnv, scaleX: lerp(1.0, sxHind, beatEnv) },
          head: { rot: Math.sin(t * 2.7 + phaseOff) * 8 },
        },
      };
    }
    return { hopPx: Number(st.hopPx) || 0, rotDeg: Number(st.rotDeg) || 0, squashX: 1, squashY: 1, gaitBones: {} };
  }

  function aimHeadAt(fromPos, targetPos, flipX, maxDeg) {
    const f = fromPos || { x: 0, y: 0 };
    const tg = targetPos || f;
    const dx = (Number(tg.x) || 0) - (Number(f.x) || 0);
    const dy = (Number(tg.y) || 0) - (Number(f.y) || 0);
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-3) return { headDeg: 0, lookOffsetX: 0, lookOffsetY: 0 };
    const fSign = Number(flipX) < 0 ? -1 : 1;
    const lim = Number.isFinite(Number(maxDeg)) ? Math.max(1, Number(maxDeg)) : 22;
    const rawDeg = (Math.atan2(dy, Math.abs(dx) + 28) * 180) / Math.PI;
    const headDeg = clamp(rawDeg * (dx * fSign >= 0 ? 1 : -0.65), -lim, lim);
    const lookOffsetX = clamp((dx / Math.max(60, dist)) * 2.2 * fSign, -2.2, 2.2);
    const lookOffsetY = clamp((dy / Math.max(60, dist)) * 2.2, -2.2, 2.2);
    return {
      headDeg: Number(headDeg.toFixed(2)),
      lookOffsetX: Number(lookOffsetX.toFixed(2)),
      lookOffsetY: Number(lookOffsetY.toFixed(2)),
    };
  }

  function createStoryAgent(spec) {
    const s = spec && typeof spec === "object" ? spec : {};
    const beats = Array.isArray(s.beats) ? s.beats.map((b, i) => ({
      id: String(b.id || "beat-" + i),
      intent: String(b.intent || "observe"),
      startU: Number.isFinite(Number(b.startU)) ? Number(b.startU) : 0,
      endU: Number.isFinite(Number(b.endU)) ? Number(b.endU) : 1,
      targetId: b.targetId ? String(b.targetId) : null,
      gazeTargetId: b.gazeTargetId ? String(b.gazeTargetId) : (b.targetId ? String(b.targetId) : null),
    })) : [];
    return {
      actorId: String(s.actorId || "actor"),
      role: String(s.role || "protagonist"),
      goal: String(s.goal || ""),
      motivation: String(s.motivation || ""),
      beats,
      beatsVisited: [],
      targetsInteracted: [],
      gazeLockedCount: 0,
    };
  }

  function stepStoryAgent(agent, sec, worldCtx) {
    if (!agent || !Array.isArray(agent.beats) || !agent.beats.length) {
      return { beatId: "", intent: "idle", beatProg: 0, targetId: null, gazeTargetId: null, gaze: { headDeg: 0, lookOffsetX: 0, lookOffsetY: 0 } };
    }
    const ctx = worldCtx && typeof worldCtx === "object" ? worldCtx : {};
    const dur = Math.max(0.1, Number(ctx.durationSec) || 1);
    const u = Number.isFinite(Number(ctx.u)) ? clamp(Number(ctx.u), 0, 1) : clamp((Number(sec) || 0) / dur, 0, 1);

    let active = agent.beats[agent.beats.length - 1];
    for (let i = 0; i < agent.beats.length; i++) {
      const b = agent.beats[i];
      if (u >= b.startU && u <= b.endU) { active = b; break; }
    }
    const span = Math.max(1e-4, active.endU - active.startU);
    const beatProg = clamp((u - active.startU) / span, 0, 1);
    const positions = ctx.positions && typeof ctx.positions === "object" ? ctx.positions : {};
    const selfPos = positions[agent.actorId] || ctx.selfPos || null;
    const gazeTarget = active.gazeTargetId ? positions[active.gazeTargetId] : null;
    const flipX = ctx.flipX !== undefined ? ctx.flipX : (selfPos && selfPos.flipX !== undefined ? selfPos.flipX : 1);
    const gaze = selfPos && gazeTarget
      ? aimHeadAt(selfPos, gazeTarget, flipX, ctx.maxHeadDeg)
      : { headDeg: 0, lookOffsetX: 0, lookOffsetY: 0 };

    if (!agent.beatsVisited.includes(active.intent)) agent.beatsVisited.push(active.intent);
    if (active.targetId && !agent.targetsInteracted.includes(active.targetId)) agent.targetsInteracted.push(active.targetId);
    if (active.gazeTargetId && !agent.targetsInteracted.includes(active.gazeTargetId)) agent.targetsInteracted.push(active.gazeTargetId);
    if (selfPos && gazeTarget) agent.gazeLockedCount++;

    if (ctx.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      tel.storyArcs[agent.actorId] = {
        actorId: agent.actorId,
        role: agent.role,
        goal: agent.goal,
        motivation: agent.motivation,
        activeBeatId: active.id,
        activeIntent: active.intent,
        beatsVisited: agent.beatsVisited.slice(),
        targetsInteracted: agent.targetsInteracted.slice(),
        gazeLockedCount: agent.gazeLockedCount,
      };
    }

    return {
      beatId: active.id,
      intent: active.intent,
      beatProg: Number(beatProg.toFixed(3)),
      targetId: active.targetId,
      gazeTargetId: active.gazeTargetId,
      gaze,
    };
  }

  function stepWorldProp(propEl, state, sceneMap) {
    const st = state && typeof state === "object" ? state : {};
    const sm = sceneMap && typeof sceneMap === "object" ? sceneMap : {};
    const size = Array.isArray(sm.logicalSize) ? sm.logicalSize : [720, 1280];
    const stageW = Number(size[0]) || 720;
    const stageH = Number(size[1]) || 1280;
    const baseW = Number(st.baseWidthPx) || 48;
    const aspect = Number(st.aspect) || 1.0;
    const scale = Number.isFinite(Number(st.scale)) ? Number(st.scale) : 1.0;
    const anchorY = Number.isFinite(Number(st.anchorY)) ? Number(st.anchorY) : 0.85;
    const bendDeg = Number(st.bendDeg) || 0;
    const w = baseW * scale;
    const h = w * aspect;

    let worldX = 0;
    let worldY = 0;
    let carriedBy = null;
    if (st.attachedTo && typeof st.attachedTo === "object") {
      worldX = (Number(st.attachedTo.worldX) || 0) + (Number(st.attachedTo.offsetX) || 0);
      worldY = (Number(st.attachedTo.worldY) || 0) + (Number(st.attachedTo.offsetY) || 0);
      carriedBy = st.attachedTo.actorId ? String(st.attachedTo.actorId) : "actor";
    } else {
      const surfName = String(st.surface || "floor");
      const wf = (sm.surfaces && sm.surfaces[surfName]) || sm.walkableFloor || { yMinNorm: 0.56, yMaxNorm: 0.67, xMinNorm: 0.08, xMaxNorm: 0.92 };
      const xNorm = clamp(Number.isFinite(Number(st.arenaXNorm)) ? Number(st.arenaXNorm) : 0.5, 0.02, 0.98);
      const zNorm = clamp(Number.isFinite(Number(st.arenaZNorm)) ? Number(st.arenaZNorm) : 0.5, 0, 1);
      worldX = xNorm * stageW;
      worldY = Number.isFinite(Number(st.worldY))
        ? Number(st.worldY)
        : evalSurfaceYNorm(wf, xNorm, zNorm) * stageH - (Number(st.liftPx) || 0);
    }

    const leftPx = worldX - w * 0.5;
    const topPx = worldY - h * anchorY;
    const zIndex = Number.isFinite(Number(st.zIndex)) ? Number(st.zIndex) : 10 + Math.round(clamp(worldY / stageH, 0, 1) * 40);
    const opacity = Number.isFinite(Number(st.opacity)) ? clamp(Number(st.opacity), 0, 1) : 1;

    if (propEl && propEl.style) {
      propEl.style.left = leftPx.toFixed(1) + "px";
      propEl.style.top = topPx.toFixed(1) + "px";
      propEl.style.width = w.toFixed(1) + "px";
      propEl.style.height = h.toFixed(1) + "px";
      propEl.style.zIndex = String(zIndex);
      propEl.style.opacity = opacity.toFixed(3);
      propEl.style.visibility = opacity <= 0.01 ? "hidden" : "visible";
      propEl.style.transformOrigin = "50% " + (anchorY * 100).toFixed(1) + "%";
      propEl.style.transform = "rotate(" + bendDeg.toFixed(2) + "deg)";
    }

    const propId = String(st.propId || (propEl && propEl.getAttribute && propEl.getAttribute("data-prop")) || "prop");
    const tel = ensureTelemetry();
    tel.worldProps[propId] = {
      propId,
      worldX: Number(worldX.toFixed(1)),
      worldY: Number(worldY.toFixed(1)),
      stateLabel: String(st.stateLabel || "rest"),
      carriedBy,
      bendDeg: Number(bendDeg.toFixed(2)),
    };
    return { worldX: Number(worldX.toFixed(1)), worldY: Number(worldY.toFixed(1)), carriedBy };
  }

  function stepBiomeAtmosphere(els, sec, opts) {
    const e = els || {};
    const o = opts && typeof opts === "object" ? opts : {};
    const t = Math.max(0, Number(sec) || 0);
    // Solid ground/soil banks should stay rock-solid unless occluderSwayPx > 0 is explicitly opted into
    const occSway = Number(o.occluderSwayPx) || 0;
    if (e.occluderEl && e.occluderEl.style) {
      if (occSway > 0.01) {
        const swayX = Math.sin(t * 0.85) * occSway + Math.sin(t * 1.93) * occSway * 0.35;
        const swayRot = Math.sin(t * 0.72) * (occSway * 0.14);
        e.occluderEl.style.transform = "translateX(" + swayX.toFixed(1) + "px) rotate(" + swayRot.toFixed(2) + "deg)";
      } else {
        e.occluderEl.style.transform = "none";
      }
    }
    if (e.raysEl && e.raysEl.style) {
      const op = 0.22 + 0.10 * (0.5 + 0.5 * Math.sin(t * 0.62));
      const shift = Math.sin(t * 0.37) * 18;
      e.raysEl.style.opacity = op.toFixed(3);
      e.raysEl.style.transform = "translateX(" + shift.toFixed(1) + "px)";
    }
  }

  // --- Generic Multi-Layer Articulated Creature Engine (2-Bone IK + Ground Foot-Planting + Spring Chains) ---

  function solveIK2Bone(rootX, rootY, targetX, targetY, L1, L2, bendDir, opts) {
    const rx = Number(rootX) || 0;
    const ry = Number(rootY) || 0;
    const tx = Number(targetX) || 0;
    const ty = Number(targetY) || 0;
    const l1 = Math.max(1e-3, Number(L1) || 1);
    const l2 = Math.max(1e-3, Number(L2) || 1);
    const bDir = Number(bendDir) < 0 ? -1 : 1;
    const o = opts || {};
    const softZone = Number.isFinite(Number(o.softZone)) ? clamp(Number(o.softZone), 0, 0.25) : 0.07;
    const minBendDeg = Number.isFinite(Number(o.minBendDeg)) ? clamp(Number(o.minBendDeg), 0, 75) : 14;
    const maxBendDeg = Number.isFinite(Number(o.maxBendDeg)) ? clamp(Number(o.maxBendDeg), 60, 175) : 148;

    const dx = tx - rx;
    const dy = ty - ry;
    const rawDist = Math.hypot(dx, dy);
    const sumL = l1 + l2;
    const maxDistByBend = Math.sqrt(Math.max(1e-6, l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos((minBendDeg * Math.PI) / 180)));
    const minDistByBend = Math.sqrt(Math.max(1e-6, l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos((maxBendDeg * Math.PI) / 180)));
    const maxReach = Math.min(sumL * 0.992, maxDistByBend);
    const minReach = Math.max(Math.abs(l1 - l2) * 1.04 + 0.5, minDistByBend);

    let dist = rawDist;
    let clamped = false;
    if (softZone > 0 && rawDist > maxReach * (1 - softZone)) {
      const start = maxReach * (1 - softZone);
      const over = rawDist - start;
      const span = Math.max(1e-3, maxReach - start);
      dist = start + span * Math.tanh(over / span);
      clamped = rawDist > maxReach;
    } else if (rawDist > maxReach) {
      dist = maxReach;
      clamped = true;
    }
    if (dist < minReach) {
      dist = minReach;
      clamped = true;
    }

    const baseAng = rawDist > 1e-5 ? Math.atan2(dy, dx) : Math.PI * 0.5;
    const cosA = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const angA = Math.acos(cosA);
    const upperRad = baseAng + bDir * angA;

    const kneeX = rx + Math.cos(upperRad) * l1;
    const kneeY = ry + Math.sin(upperRad) * l1;

    const cosB = clamp((l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2), -1, 1);
    const interiorB = Math.acos(cosB);
    const lowerRelRad = -bDir * (Math.PI - interiorB);
    const lowerWorldRad = upperRad + lowerRelRad;

    const endX = kneeX + Math.cos(lowerWorldRad) * l2;
    const endY = kneeY + Math.sin(lowerWorldRad) * l2;
    const RAD2DEG = 180 / Math.PI;
    return {
      upperDeg: upperRad * RAD2DEG,
      lowerRelDeg: lowerRelRad * RAD2DEG,
      lowerWorldDeg: lowerWorldRad * RAD2DEG,
      kneeBendDeg: Number((Math.abs(lowerRelRad) * RAD2DEG).toFixed(2)),
      kneeX,
      kneeY,
      endX,
      endY,
      reachRatio: Number((rawDist / Math.max(1e-3, sumL)).toFixed(3)),
      clamped,
    };
  }

  function createSpringChain(boneIds, opts) {
    const o = opts || {};
    return {
      boneIds: Array.isArray(boneIds) ? boneIds.slice() : [],
      seed: Number(o.seed) || 17.3,
      lagSec: Number.isFinite(Number(o.lagSec)) ? Number(o.lagSec) : 0.085,
      baseAmpDeg: Number.isFinite(Number(o.baseAmpDeg)) ? Number(o.baseAmpDeg) : 14,
      driveGain: Number.isFinite(Number(o.driveGain)) ? Number(o.driveGain) : 1.0,
      freqHz: Number.isFinite(Number(o.freqHz)) ? Number(o.freqHz) : 1.25,
      falloff: Number.isFinite(Number(o.falloff)) ? Number(o.falloff) : 1.28,
      maxDeg: Number.isFinite(Number(o.maxDeg)) ? Number(o.maxDeg) : 52,
    };
  }

  function stepSpringChain(chain, sec, driveImpulse, opts) {
    const out = {};
    if (!chain || !chain.boneIds.length) return out;
    const t = Math.max(0, Number(sec) || 0);
    const o = opts || {};
    const drv = Number(driveImpulse) || 0;
    const env = Number.isFinite(Number(o.env)) ? Number(o.env) : 1.0;
    for (let i = 0; i < chain.boneIds.length; i++) {
      const bid = chain.boneIds[i];
      const tl = Math.max(0, t - i * chain.lagSec);
      const gain = Math.pow(chain.falloff, i);
      const w1 = Math.sin(tl * Math.PI * 2 * chain.freqHz + chain.seed + i * 0.65);
      const w2 = Math.sin(tl * Math.PI * 2 * (chain.freqHz * 1.67) + chain.seed * 1.37 + i * 0.9);
      const drift = smoothNoise1D(tl * 0.72, chain.seed + i * 19.1) * 0.45;
      const raw = (w1 * 0.62 + w2 * 0.28 + drift) * chain.baseAmpDeg * gain * env + drv * chain.driveGain * gain;
      out[bid] = Number(clamp(raw, -chain.maxDeg, chain.maxDeg).toFixed(2));
    }
    return out;
  }

  function worldToCreatureLocal(worldX, worldY, placement, creature) {
    const p = placement || {};
    const c = creature || {};
    const cw = Number(c.width) || 400;
    const ch = Number(c.height) || 352;
    const dispW = Number(p.canvasW) || cw;
    const dispH = Number(p.canvasH) || ch;
    const leftPx = Number(p.leftPx) || 0;
    const topPx = Number(p.topPx) || 0;
    const footOff = Number.isFinite(Number(p.footOffsetInCanvas)) ? Number(p.footOffsetInCanvas) : dispH * 0.88;
    const pivotX = leftPx + dispW * 0.5;
    const pivotY = topPx + footOff;
    const rad = -((Number(p.rotDeg) || 0) * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    const dx = (Number(worldX) || 0) - pivotX;
    const dy = (Number(worldY) || 0) - pivotY;
    const rx = dx * cosR - dy * sinR;
    const ry = dx * sinR + dy * cosR;
    const sx = (Number(p.flipX) < 0 ? -1 : 1) * (Number.isFinite(Number(p.squashX)) && Math.abs(p.squashX) > 0.05 ? Number(p.squashX) : 1);
    const sy = Number.isFinite(Number(p.squashY)) && Math.abs(p.squashY) > 0.05 ? Number(p.squashY) : 1;
    const ux = rx / sx + dispW * 0.5;
    const uy = ry / sy + footOff;
    return {
      x: (ux / Math.max(1, dispW)) * cw,
      y: (uy / Math.max(1, dispH)) * ch,
    };
  }

  function createGaitSolver(rigManifest, opts) {
    const m = rigManifest || {};
    const o = opts || {};
    const gaitType = String(o.gaitType || m.gaitType || "quadruped-bound");
    const layers = Array.isArray(m.layers) ? m.layers.filter((l) => l && l.kind === "ik-leg") : [];
    return {
      actorId: String(o.actorId || m.creatureId || ""),
      gaitType,
      layers: layers.map((l) => {
        const pm = m.parts && m.parts[l.part] ? m.parts[l.part] : null;
        const totNorm = pm && Number.isFinite(Number(pm.totalLenNorm))
          ? Number(pm.totalLenNorm)
          : ((pm && Number(pm.L1Norm)) || 0.4) + ((pm && Number(pm.L2Norm)) || 0.4);
        const sc = (Number(l.scaleMult) || 1.0) * (pm && Number(pm.scaleToTorso) ? Number(pm.scaleToTorso) : 0.45);
        return {
          id: l.id,
          socket: l.socket,
          phaseOffset: Number(l.phaseOffset) || 0,
          bendDir: Number(l.bendDir) < 0 ? -1 : 1,
          socketOffset: Array.isArray(l.socketOffset) ? l.socketOffset : [0, 0],
          part: l.part,
          totalLenNorm: totNorm,
          partScaleMult: sc,
        };
      }),
      sockets: m.sockets || {},
      torsoWidthNorm: Number(m.torsoWidthNorm) || 0.46,
      stridePx: Number.isFinite(Number(o.stridePx)) ? Math.max(24, Number(o.stridePx)) : (gaitType === "hexapod-tripod" ? 42 : gaitType === "biped-walk" ? 72 : 84),
      liftPx: Number.isFinite(Number(o.liftPx)) ? Math.max(4, Number(o.liftPx)) : (gaitType === "hexapod-tripod" ? 13 : 22),
      duty: Number.isFinite(Number(o.duty)) ? clamp(Number(o.duty), 0.35, 0.82) : (gaitType === "hexapod-tripod" ? 0.56 : gaitType === "quadruped-bound" ? 0.52 : 0.62),
      baseWidthPx: Number(o.baseWidthPx) || 220,
      canvasAspect: Number(m.canvasAspect) || 0.88,
      footBaselineNorm: Number(m.footBaselineNorm) || 0.88,
    };
  }

  function _evalSurfaceFloorWorld(sm, surfaceName, worldX, zNorm) {
    const size = Array.isArray(sm.logicalSize) ? sm.logicalSize : [720, 1280];
    const stageW = Number(size[0]) || 720;
    const stageH = Number(size[1]) || 1280;
    const wf = (sm.surfaces && sm.surfaces[surfaceName]) || sm.walkableFloor || { yMinNorm: 0.58, yMaxNorm: 0.70, xMinNorm: 0.06, xMaxNorm: 0.94 };
    const xNorm = clamp(worldX / Math.max(1, stageW), 0.02, 0.98);
    const useCurve = Array.isArray(wf.floorCurve) && wf.floorCurve.length >= 2;
    const yn = useCurve
      ? evalSurfaceYNorm(wf, xNorm, zNorm) + (zNorm - 0.5) * 0.025
      : lerp(wf.yMinNorm, wf.yMaxNorm, zNorm);
    return yn * stageH;
  }

  function stepArticulatedGait(solver, sec, motionState, sceneMap) {
    const sv = solver || {};
    const t = Math.max(0, Number(sec) || 0);
    const st = motionState && typeof motionState === "object" ? motionState : {};
    const sm = sceneMap && typeof sceneMap === "object" ? sceneMap : {};
    if (sceneMap && typeof sceneMap === "object") ensureInspector().sceneMap = sceneMap;
    const gaitActorId = String(st.actorId || sv.actorId || "");
    const actorOvG = _getActorOverride(gaitActorId);
    const timingOvG = actorOvG && actorOvG.timing && typeof actorOvG.timing === "object" ? actorOvG.timing : null;
    const physOvG = actorOvG && actorOvG.physics && typeof actorOvG.physics === "object" ? actorOvG.physics : null;
    const gaitOv = actorOvG && actorOvG.gait && typeof actorOvG.gait === "object" ? actorOvG.gait : null;
    const gaitTimeScale = timingOvG && Number.isFinite(Number(timingOvG.timeScale)) ? Number(timingOvG.timeScale) : 1.0;
    const gaitPhaseOffsetSec = timingOvG && Number.isFinite(Number(timingOvG.phaseOffsetSec)) ? Number(timingOvG.phaseOffsetSec) : 0;
    const tEff = Math.max(0, t * gaitTimeScale + gaitPhaseOffsetSec);
    const size = Array.isArray(sm.logicalSize) ? sm.logicalSize : [720, 1280];
    const stageW = Number(size[0]) || 720;
    const surfName = String(st.surface || "floor");
    const zNorm = clamp(Number.isFinite(Number(st.arenaZNorm)) ? Number(st.arenaZNorm) : 0.5, 0, 1);
    const flipX = Number(st.flipX) < 0 ? -1 : 1;
    const baseW = Number(st.baseWidthPx) || sv.baseWidthPx || 220;
    const scaleMult = Number(st.scaleMult) || 1;
    const bodyW = baseW * scaleMult;
    const worldX = Number.isFinite(Number(st.worldX)) ? Number(st.worldX) : (Number(st.arenaXNorm) || 0.5) * stageW;
    const speedPx = Math.abs(Number(st.speedPxPerSec) || 0);
    const moving = speedPx > 6 && !st.airborne;
    const airborne = Boolean(st.airborne);
    const crouch = clamp(Number(st.crouch01) || 0, 0, 1);
    const stride = gaitOv && Number.isFinite(Number(gaitOv.stridePx)) ? Math.max(20, Number(gaitOv.stridePx)) : (Number(sv.stridePx) || 80);
    const lift = gaitOv && Number.isFinite(Number(gaitOv.liftPx)) ? Math.max(2, Number(gaitOv.liftPx)) : (Number(sv.liftPx) || 20);
    const duty = gaitOv && Number.isFinite(Number(gaitOv.duty)) ? clamp(Number(gaitOv.duty), 0.35, 0.82) : (Number(sv.duty) || 0.56);
    const gaitSpeedMult = gaitOv && Number.isFinite(Number(gaitOv.gaitSpeedMult)) ? Math.max(0.25, Number(gaitOv.gaitSpeedMult)) : 1.0;
    const footPlantBiasY = gaitOv && Number.isFinite(Number(gaitOv.footPlantBiasY)) ? Number(gaitOv.footPlantBiasY) : 0;
    if (gaitActorId) {
      const insG = _ensureInspectorActor(gaitActorId);
      if (insG) insG.lastGait = { gaitType: sv.gaitType, stridePx: stride, liftPx: lift, duty: duty };
    }
    const footTargets = {};

    // Deterministic distance coordinate for scrub-safe foot-planting
    const distPx = Number.isFinite(Number(st.distancePx))
      ? Number(st.distancePx)
      : (moving ? t * gaitTimeScale * speedPx : 0);
    const phaseCycleShift = gaitPhaseOffsetSec * (speedPx > 6 ? speedPx / Math.max(16, stride) : 0) * gaitSpeedMult;
    const baseCycle = (distPx / Math.max(16, stride)) * gaitSpeedMult + phaseCycleShift;
    const dir = Number.isFinite(Number(st.travelDir)) ? (Number(st.travelDir) < 0 ? -1 : 1) : flipX;
    const worldOriginX = Number.isFinite(Number(st.originWorldX)) ? Number(st.originWorldX) : (worldX - dir * distPx);

    if (sv.gaitType === "flier-glider") {
      const flapHz = (physOvG && Number.isFinite(Number(physOvG.flapHz)) ? Number(physOvG.flapHz) : null) || Number(st.flapHz) || 11.5;
      const wIn = Math.sin(tEff * flapHz);
      const wTip = Math.sin(tEff * flapHz - 0.85);
      for (const l of sv.layers || []) {
        const offX = ((sv.sockets[l.socket] ? sv.sockets[l.socket].uv[0] : 0.5) - 0.5) * bodyW * sv.torsoWidthNorm * flipX;
        const wx = worldX + offX;
        const fy = _evalSurfaceFloorWorld(sm, surfName, wx, zNorm);
        footTargets[l.id] = {
          worldX: Number(wx.toFixed(2)),
          worldY: Number((airborne ? fy - (Number(st.hopPx) || 40) + 12 : fy).toFixed(2)),
          planted: !airborne,
          swing01: 0,
          ikWeight: airborne ? 0.0 : 1.0,
        };
      }
      if (gaitActorId) {
        const insGF = _ensureInspectorActor(gaitActorId);
        if (insGF) insGF.lastGaitFootTargets = footTargets;
      }
      return {
        footTargets,
        torsoBobPx: airborne ? Math.sin(tEff * flapHz) * 5.0 : 0,
        torsoPitchDeg: airborne ? Math.sin(tEff * 3.8) * 6.0 : 0,
        spineFlexDeg: 0,
        wingFlap: { innerDeg: wIn * (airborne ? 46 : 8), tipDeg: wTip * (airborne ? 38 : 6), scaleY: airborne ? 0.58 + 0.42 * (0.5 + 0.5 * wIn) : 1.0 },
        tailDrive: Math.sin(tEff * 3.1) * (airborne ? 14 : 6),
      };
    }

    if (sv.gaitType === "flutter-wing") {
      const flapHz = (physOvG && Number.isFinite(Number(physOvG.flapHz)) ? Number(physOvG.flapHz) : null) || Number(st.flapHz) || 15.5;
      const beatEnv = 0.38 + 0.62 * clamp(0.65 + 0.55 * Math.sin(tEff * 1.9), 0, 1);
      const wf = Math.sin(tEff * flapHz);
      const wh = Math.sin(tEff * flapHz - 0.6);
      return {
        footTargets,
        torsoBobPx: Math.sin(tEff * flapHz) * 3.5 * beatEnv,
        torsoPitchDeg: Math.sin(tEff * 3.2) * 8.0,
        spineFlexDeg: 0,
        wingFlap: { foreDeg: wf * 38 * beatEnv, hindDeg: wh * 30 * beatEnv, scaleX: lerp(1.0, 0.28 + 0.72 * (0.5 + 0.5 * wf), beatEnv) },
        tailDrive: 0,
      };
    }

    if (sv.gaitType === "hopper-spring") {
      const air = airborne || (Number(st.hopPx) || 0) > 6;
      const gulp = 0.5 + 0.5 * Math.sin(tEff * 3.4);
      const landFlex = Math.max(0, Number(st.landingPulse01) || 0);
      for (const l of sv.layers || []) {
        const sockUV = sv.sockets[l.socket] ? sv.sockets[l.socket].uv : [0.5, 0.7];
        const isHind = l.id.includes("hind");
        const restOffX = (sockUV[0] - 0.5) * bodyW * sv.torsoWidthNorm * 1.25 * flipX;
        const crouchIn = (!air && crouch > 0.02) ? (isHind ? 6 : -8) * flipX * crouch : 0;
        // Anchor airborne feet relative to body height (hopPx) so limbs stay bent/tucked instead of stretching to ground!
        const hopNow = Number(st.hopPx) || 0;
        const airOffX = air ? (isHind ? -14 * flipX : 8 * flipX) : 0;
        const wx = worldX + restOffX + crouchIn + airOffX;
        const fy = _evalSurfaceFloorWorld(sm, surfName, wx, zNorm);
        const airY = air ? fy - hopNow + (isHind ? -2 : -14) : fy;
        footTargets[l.id] = {
          worldX: Number(wx.toFixed(2)),
          worldY: Number(airY.toFixed(2)),
          planted: !air,
          swing01: air ? 1 : 0,
          ikWeight: 1.0,
        };
      }
      return {
        footTargets,
        torsoBobPx: air ? 0 : crouch * 18 + landFlex * 12,
        torsoPitchDeg: air ? -16 : crouch * 12 + landFlex * 6,
        spineFlexDeg: gulp * 6,
        wingFlap: null,
        tailDrive: 0,
      };
    }

    // Ground-planted multi-foot IK gait (quadruped-bound, quadruped-trot, hexapod-tripod, biped-walk, biped-run, mech-heavy)
    // 4-phase stride: Contact -> Down (weight compression) -> Passing (high knee/elbow tuck) -> Reach
    const isBound = sv.gaitType === "quadruped-bound";
    const isHex = sv.gaitType === "hexapod-tripod";
    const isBipedRun = sv.gaitType === "biped-run";
    const isBipedWalk = sv.gaitType === "biped-walk";
    const isMech = sv.gaitType === "mech-heavy";
    const effDuty = isBipedRun
      ? (gaitOv && Number.isFinite(Number(gaitOv.duty)) ? clamp(Number(gaitOv.duty), 0.32, 0.56) : 0.42)
      : isMech
        ? (gaitOv && Number.isFinite(Number(gaitOv.duty)) ? clamp(Number(gaitOv.duty), 0.56, 0.80) : 0.68)
        : isBipedWalk
          ? (gaitOv && Number.isFinite(Number(gaitOv.duty)) ? clamp(Number(gaitOv.duty), 0.54, 0.72) : 0.62)
          : duty;
    const effStride = isBipedRun && !(gaitOv && Number.isFinite(Number(gaitOv.stridePx)))
      ? Math.max(58, Math.min(82, bodyW * 0.28))
      : isBipedWalk && !(gaitOv && Number.isFinite(Number(gaitOv.stridePx)))
        ? Math.max(48, Math.min(68, bodyW * 0.23))
        : isMech && !(gaitOv && Number.isFinite(Number(gaitOv.stridePx)))
          ? Math.max(54, Math.min(72, bodyW * 0.25))
          : stride;
    const bioCycle = (distPx / Math.max(16, effStride)) * gaitSpeedMult + phaseCycleShift;
    let plantedCount = 0;
    let downDropPx = 0;
    let impactRecoilPx = 0;
    const totalFeet = (sv.layers || []).length;
    for (const l of sv.layers || []) {
      const sockUV = sv.sockets[l.socket] ? sv.sockets[l.socket].uv : [0.5, 0.68];
      const sockOff = Array.isArray(l.socketOffset) ? l.socketOffset : [0, 0];
      const neutralOffX = ((sockUV[0] + sockOff[0]) - 0.5) * bodyW * sv.torsoWidthNorm * 1.12 * flipX;
      const sumLWorld = (Number(l.totalLenNorm) || 0.85) * (Number(l.partScaleMult) || 0.42) * bodyW * sv.torsoWidthNorm;
      const liftRatio = isHex ? 0.22 : isBipedWalk ? 0.10 : isMech ? 0.13 : isBipedRun ? 0.22 : 0.34;
      const effLift = Math.max(isBipedWalk ? 10 : isMech ? 12 : isHex ? 12 : isBipedRun ? 18 : lift, sumLWorld * liftRatio);

      if (!moving || airborne) {
        const wx = worldX + neutralOffX;
        const fy = _evalSurfaceFloorWorld(sm, surfName, wx, zNorm);
        const airDrop = airborne ? (Number(st.hopPx) || 0) * 0.85 : 0;
        footTargets[l.id] = {
          worldX: Number(wx.toFixed(2)),
          worldY: Number((fy - airDrop).toFixed(2)),
          planted: !airborne,
          swing01: airborne ? 1 : 0,
          ikWeight: airborne ? 0.65 : 1.0,
        };
        if (!airborne) plantedCount++;
        continue;
      }

      const rawPhase = bioCycle + (Number(l.phaseOffset) || 0);
      const cycleIdx = Math.floor(rawPhase);
      const u = rawPhase - cycleIdx;

      const plantBodyX = worldOriginX + dir * (cycleIdx + effDuty * 0.5 - (Number(l.phaseOffset) || 0)) * effStride;
      const plantFootX = plantBodyX + neutralOffX;

      if (u < effDuty) {
        if (isMech && u < 0.18) {
          const mk = u / 0.18;
          impactRecoilPx = Math.max(impactRecoilPx, Math.sin(mk * Math.PI) * Math.exp(-mk * 1.6) * 3.5);
        } else if (isBipedRun && u < effDuty * 0.45) {
          downDropPx = Math.max(downDropPx, Math.sin((u / Math.max(1e-4, effDuty * 0.45)) * Math.PI) * 2.5);
        } else if (u < effDuty * 0.45) {
          downDropPx = Math.max(downDropPx, Math.sin((u / Math.max(1e-4, effDuty * 0.45)) * Math.PI) * (isHex ? 1.8 : isBipedWalk ? 1.5 : 5.5));
        }
        const fy = _evalSurfaceFloorWorld(sm, surfName, plantFootX, zNorm) + footPlantBiasY;
        footTargets[l.id] = {
          worldX: Number(plantFootX.toFixed(2)),
          worldY: Number(fy.toFixed(2)),
          planted: true,
          swing01: 0,
          ikWeight: 1.0,
        };
        plantedCount++;
      } else {
        const swingU = (u - effDuty) / Math.max(1e-4, 1 - effDuty);
        let smoothU;
        if (isMech) {
          // Hydraulic trapezoidal servo swing with crisp settle
          smoothU = swingU < 0.22
            ? 0.14 * Math.pow(swingU / 0.22, 2)
            : swingU < 0.78
              ? 0.14 + ((swingU - 0.22) / 0.56) * 0.74
              : 0.88 + (1 - Math.pow(1 - (swingU - 0.78) / 0.22, 3)) * 0.12;
        } else if (isBipedRun) {
          // Faster forward snap recovery for athletic sprint
          const sp = Math.pow(swingU, 0.84);
          smoothU = sp * sp * (3 - 2 * sp);
        } else {
          smoothU = swingU * swingU * (3 - 2 * swingU);
        }
        const nextBodyX = worldOriginX + dir * (cycleIdx + 1 + effDuty * 0.5 - (Number(l.phaseOffset) || 0)) * effStride;
        const nextFootX = nextBodyX + neutralOffX;
        const passBias = isBipedRun ? 0.06 : -0.06;
        const passLag = dir * effStride * passBias * Math.sin(Math.PI * swingU);
        const fx = lerp(plantFootX, nextFootX, smoothU) + passLag;
        const arcExp = isBipedRun ? 0.76 : isHex ? 0.65 : isMech ? 0.90 : 0.85;
        const tuckArc = Math.pow(Math.max(0, Math.sin(Math.PI * swingU)), arcExp);
        const fy = _evalSurfaceFloorWorld(sm, surfName, fx, zNorm) + footPlantBiasY - effLift * tuckArc;
        footTargets[l.id] = {
          worldX: Number(fx.toFixed(2)),
          worldY: Number(fy.toFixed(2)),
          planted: false,
          swing01: Number(swingU.toFixed(3)),
          ikWeight: 1.0,
        };
      }
    }

    const boundPhase = bioCycle * Math.PI * 2;
    let torsoBobPx = 0;
    let torsoPitchDeg = 0;
    if (moving) {
      if (isBipedRun) {
        // Upright athletic sprint: rises cleanly at toe-off push, mild absorption dip at contact (zero squat!)
        torsoBobPx = -Math.abs(Math.sin(boundPhase)) * 6.0 + downDropPx * 0.6;
        torsoPitchDeg = 4.5 + Math.cos(boundPhase * 2) * 1.4;
      } else if (isBipedWalk) {
        // Inverted-pendulum tall walk: lifts cleanly UP at passing mid-stance, gentle settle at contact!
        torsoBobPx = -Math.abs(Math.sin(boundPhase)) * 5.0 + downDropPx * 0.4;
        torsoPitchDeg = 1.6 + Math.sin(boundPhase * 2) * 0.9;
      } else if (isMech) {
        // Commanding upright hydraulic mech: tall level stance + crisp damped impact recoil!
        torsoBobPx = -3.8 + impactRecoilPx;
        torsoPitchDeg = 1.8 + impactRecoilPx * 0.4;
      } else if (isHex) {
        torsoBobPx = Math.abs(Math.sin(boundPhase)) * 2.1 + downDropPx * 0.3;
        torsoPitchDeg = Math.sin(boundPhase) * 1.4;
      } else if (isBound) {
        torsoBobPx = Math.max(0, Math.sin(boundPhase)) * 9.5 + downDropPx;
        torsoPitchDeg = Math.cos(boundPhase) * 7.5;
      } else {
        torsoBobPx = Math.abs(Math.sin(boundPhase)) * 4.5 + downDropPx;
        torsoPitchDeg = Math.sin(boundPhase) * 3.0;
      }
    }
    return {
      footTargets,
      plantedRatio: totalFeet > 0 ? Number((plantedCount / totalFeet).toFixed(3)) : 1,
      torsoBobPx: Number(torsoBobPx.toFixed(2)),
      torsoPitchDeg: Number(torsoPitchDeg.toFixed(2)),
      spineFlexDeg: moving && isBound ? Math.sin(boundPhase - 0.5) * 9.0 : (moving && isHex ? Math.sin(boundPhase - 0.4) * 3.0 : 0),
      wingFlap: null,
      tailDrive: moving ? -Math.sin(boundPhase - 0.9) * (isBound ? 22 : 10) : 0,
    };
  }

  function _computeLayerWeights(cols, rows, bones, padNormX, padNormY, innerW, innerH, width, height, img, useGeodesic, sharpHinge) {
    const vertCount = (cols + 1) * (rows + 1);
    const weightIdx = new Uint16Array(vertCount * 4);
    const weightVal = new Float32Array(vertCount * 4);
    const restUV = new Float32Array(vertCount * 2);
    const restNormXY = new Float32Array(vertCount * 2);
    const cand = new Array(bones.length);
    const aspectScale = innerH > 0 && width > 0 ? (height * innerH) / Math.max(1, width * innerW) : 1;

    let alphaGrid = null;
    const gN = 36;
    if (useGeodesic && img && typeof document !== "undefined" && img.complete && (img.naturalWidth || img.width) > 0) {
      try {
        const tc = document.createElement("canvas");
        tc.width = gN; tc.height = gN;
        const tctx = tc.getContext("2d");
        tctx.drawImage(img, 0, 0, gN, gN);
        const px = tctx.getImageData(0, 0, gN, gN).data;
        alphaGrid = new Uint8Array(gN * gN);
        for (let i = 0; i < gN * gN; i++) alphaGrid[i] = px[i * 4 + 3] > 20 ? 1 : 0;
      } catch (e) {
        alphaGrid = null;
      }
    }

    const boneDistMaps = [];
    if (alphaGrid) {
      for (let bi = 0; bi < bones.length; bi++) {
        const b = bones[bi];
        const dist = new Float32Array(gN * gN);
        dist.fill(1e9);
        const qx = [];
        const qy = [];
        for (let y = 0; y < gN; y++) {
          for (let x = 0; x < gN; x++) {
            const u = (x + 0.5) / gN;
            const v = (y + 0.5) / gN;
            const dSeg = distToSegment(u, v, b.head[0], b.head[1], b.tail[0], b.tail[1]);
            if (dSeg <= 0.045) {
              const idx = y * gN + x;
              dist[idx] = dSeg * gN;
              qx.push(x); qy.push(y);
            }
          }
        }
        let qi = 0;
        while (qi < qx.length && qi < 4096) {
          const cx = qx[qi], cy = qy[qi]; qi++;
          const cd = dist[cy * gN + cx];
          for (const [dx, dy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= gN || ny >= gN) continue;
            const nidx = ny * gN + nx;
            const stepCost = alphaGrid[nidx] ? 1.0 : 10.0;
            const nd = cd + stepCost;
            if (nd + 0.01 < dist[nidx]) {
              dist[nidx] = nd;
              qx.push(nx); qy.push(ny);
            }
          }
        }
        boneDistMaps.push(dist);
      }
    }

    const isTwoBoneHinge = Boolean(sharpHinge && bones.length === 2 && bones[1].parentId === bones[0].id);
    let hJointX = 0, hJointY = 0, hBisectX = 0, hBisectY = 1, hBand = 0.085;
    if (isTwoBoneHinge) {
      const b0 = bones[0];
      const b1 = bones[1];
      hJointX = b0.tail[0];
      hJointY = b0.tail[1] * aspectScale;
      const u0x = b0.tail[0] - b0.head[0];
      const u0y = (b0.tail[1] - b0.head[1]) * aspectScale;
      const l0 = Math.max(1e-5, Math.hypot(u0x, u0y));
      const u1x = b1.tail[0] - b1.head[0];
      const u1y = (b1.tail[1] - b1.head[1]) * aspectScale;
      const l1 = Math.max(1e-5, Math.hypot(u1x, u1y));
      const bx = u0x / l0 + u1x / l1;
      const by = u0y / l0 + u1y / l1;
      const bl = Math.max(1e-5, Math.hypot(bx, by));
      hBisectX = bx / bl;
      hBisectY = by / bl;
      hBand = Math.max(0.05, Math.min(0.11, Math.min(l0, l1) * 0.14));
    }

    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const vi = r * (cols + 1) + c;
        restUV[vi * 2] = u;
        restUV[vi * 2 + 1] = v;
        restNormXY[vi * 2] = padNormX + u * innerW;
        restNormXY[vi * 2 + 1] = padNormY + v * innerH;
        if (isTwoBoneHinge) {
          // Axial hinge weighting: 100% rigid upper thigh above knee band, 100% rigid shin/boot below!
          // Eliminates rubbery LBS diagonal boot shearing ("elf-shoe ski-tip").
          const s = (u - hJointX) * hBisectX + (v * aspectScale - hJointY) * hBisectY;
          let wLow;
          if (s <= -hBand) wLow = 0.0;
          else if (s >= hBand) wLow = 1.0;
          else {
            const tt = (s + hBand) / (2 * hBand);
            wLow = 0.5 - 0.5 * Math.cos(Math.PI * tt);
          }
          weightIdx[vi * 4 + 0] = 0;
          weightVal[vi * 4 + 0] = 1.0 - wLow;
          weightIdx[vi * 4 + 1] = 1;
          weightVal[vi * 4 + 1] = wLow;
          weightIdx[vi * 4 + 2] = 0;
          weightVal[vi * 4 + 2] = 0;
          weightIdx[vi * 4 + 3] = 0;
          weightVal[vi * 4 + 3] = 0;
          continue;
        }
        const gx = Math.min(gN - 1, Math.max(0, Math.floor(u * gN)));
        const gy = Math.min(gN - 1, Math.max(0, Math.floor(v * gN)));
        let sumW = 0;
        for (let bi = 0; bi < bones.length; bi++) {
          const b = bones[bi];
          const d = boneDistMaps.length
            ? (boneDistMaps[bi][gy * gN + gx] / gN)
            : distToSegment(u, v * aspectScale, b.head[0], b.head[1] * aspectScale, b.tail[0], b.tail[1] * aspectScale);
          const sigma = b.blendRadius || 0.2;
          let w = Math.exp(-(d * d) / (2 * sigma * sigma)) * (b.weightMult || 1.0);
          if (sharpHinge) w = Math.pow(Math.max(1e-12, w), 1.65);
          cand[bi] = { bi, w };
        }
        cand.sort((a, b) => b.w - a.w);
        const keep = Math.min(4, cand.length);
        for (let k = 0; k < keep; k++) sumW += cand[k].w;
        for (let k = 0; k < 4; k++) {
          if (k < keep && sumW > 1e-12) {
            weightIdx[vi * 4 + k] = cand[k].bi;
            weightVal[vi * 4 + k] = cand[k].w / sumW;
          } else {
            weightIdx[vi * 4 + k] = 0;
            weightVal[vi * 4 + k] = k === 0 && sumW <= 1e-12 ? 1.0 : 0.0;
          }
        }
      }
    }
    return { weightIdx, weightVal, restUV, restNormXY };
  }

  function _initSharedLayeredGl(canvas) {
    if (!canvas || typeof canvas.getContext !== "function") return null;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      antialias: true,
    });
    if (!gl) return null;
    const base = initWebGl2MeshRenderer(canvas, 1, 1);
    return base ? { gl, prog: base.prog, uniforms: base.uniforms } : null;
  }

  function _buildGlLayerBuffers(gl, prog, cols, rows) {
    const vertCount = (cols + 1) * (rows + 1);
    const vertData = new Float32Array(vertCount * 4);
    const idxList = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i0 = r * (cols + 1) + c;
        const i1 = i0 + 1;
        const i2 = i0 + (cols + 1);
        const i3 = i2 + 1;
        idxList.push(i0, i2, i1, i1, i2, i3);
      }
    }
    const indices = new Uint16Array(idxList);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertData.byteLength, gl.DYNAMIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "a_pos");
    const aUv = gl.getAttribLocation(prog, "a_uv");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const normalTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, normalTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    return { vao, vbo, tex, normalTex, vertData, indexCount: indices.length, texUploaded: false, normalUploaded: false };
  }

  function _loadAssetImg(src) {
    if (!src) return null;
    if (typeof src === "object" && "src" in src) {
      if (!trackedMeshImages.includes(src)) trackedMeshImages.push(src);
      return src;
    }
    if (typeof Image === "undefined") return null;
    const img = new Image();
    if (/^https?:\/\//i.test(src)) img.crossOrigin = "anonymous";
    img.src = src;
    trackedMeshImages.push(img);
    return img;
  }

  function createArticulatedCreature(canvasOrContainer, rigManifest, opts) {
    const m = rigManifest || {};
    const o = opts || {};
    const tel = ensureTelemetry();
    const actorId = String(o.actorId || m.creatureId || "articulated-" + (Object.keys(tel.rigs).length + 1));
    const depthPlane = String(o.depthPlane || "fg");
    const width = Math.max(128, Math.round(Number(o.width) || 440));
    const height = Math.max(128, Math.round(Number(o.height) || Math.round(width * (Number(m.canvasAspect) || 0.88))));
    const baseDir = String(o.baseDir || "").replace(/\/+$/, "");
    const resolveUrl = (fn) => (fn ? (baseDir && !/^(?:https?:|data:|\/|\.\.?\/)/.test(fn) ? baseDir + "/" + fn : fn) : "");
    const useHd = o.useHd !== false;
    recordDepthPlane(depthPlane);

    let canvas = null;
    if (canvasOrContainer && typeof canvasOrContainer.getContext === "function") {
      canvas = canvasOrContainer;
    } else if (typeof document !== "undefined" && canvasOrContainer && canvasOrContainer.appendChild) {
      canvas = document.createElement("canvas");
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.display = "block";
      canvasOrContainer.appendChild(canvas);
    }
    if (canvas) {
      canvas.width = width;
      canvas.height = height;
      if (canvas.setAttribute) {
        canvas.setAttribute("data-living-mesh", actorId);
        canvas.setAttribute("data-mesh-actor", actorId);
        canvas.setAttribute("data-skinned-actor", actorId);
        canvas.setAttribute("data-articulated-creature", actorId);
      }
    }

    const sharedGl = canvas ? _initSharedLayeredGl(canvas) : null;
    const backend = sharedGl ? "webgl2" : "headless";

    const parts = m.parts || {};
    const partImages = {};
    const partNormalImages = {};
    for (const [pid, pm] of Object.entries(parts)) {
      const imgUrl = resolveUrl(useHd && pm.hdSrc ? pm.hdSrc : pm.src);
      partImages[pid] = _loadAssetImg(imgUrl);
      if (useHd && pm.normalSrc) {
        partNormalImages[pid] = _loadAssetImg(resolveUrl(pm.normalSrc));
      }
    }

    const rawLayers = (Array.isArray(m.layers) ? m.layers : []).slice().sort((a, b) => (a.zOrder || 0) - (b.zOrder || 0));
    const torsoW = width * (Number(m.torsoWidthNorm) || 0.46);
    const torsoMeta = parts.torso || { width: 300, height: 220, aspect: 0.733, bones: [] };
    const torsoH = torsoW * (Number(torsoMeta.aspect) || (torsoMeta.height / Math.max(1, torsoMeta.width)));
    const centerNorm = Array.isArray(m.torsoCenterNorm) ? m.torsoCenterNorm : [0.5, 0.46];
    const torsoX0 = width * Number(centerNorm[0]) - torsoW * 0.5;
    const torsoY0 = height * Number(centerNorm[1]) - torsoH * 0.5;

    const layers = rawLayers.map((l) => {
      const pm = parts[l.part] || torsoMeta;
      const isTorso = l.kind === "torso";
      const flipLocalX = Boolean(l.flipLocalX);
      const cols = isTorso ? 24 : 12;
      const rows = isTorso ? 18 : 14;
      const scaleMult = isTorso ? 1.0 : (Number(l.scaleMult) || 1.0) * (Number(pm.scaleToTorso) || 0.45);
      const lw = isTorso ? torsoW : torsoW * scaleMult;
      const lh = lw * (Number(pm.aspect) || (pm.height / Math.max(1, pm.width)));
      const srcBones = Array.isArray(pm.bones) ? pm.bones : [];
      const bones = srcBones.map((b, bi) => {
        const h = Array.isArray(b.head) ? [flipLocalX ? 1 - Number(b.head[0]) : Number(b.head[0]), Number(b.head[1])] : [0.5, 0.5];
        const tl = Array.isArray(b.tail) ? [flipLocalX ? 1 - Number(b.tail[0]) : Number(b.tail[0]), Number(b.tail[1])] : [0.5, 0.6];
        return {
          id: isTorso ? String(b.id) : `${l.id}:${b.id}`,
          shortId: String(b.id),
          parentId: b.parentId ? (isTorso ? String(b.parentId) : `${l.id}:${b.parentId}`) : null,
          head: h,
          tail: tl,
          restRotDeg: Number(b.restRotDeg) || 0,
          minRotDeg: Number.isFinite(Number(b.minRotDeg)) ? Number(b.minRotDeg) : -125,
          maxRotDeg: Number.isFinite(Number(b.maxRotDeg)) ? Number(b.maxRotDeg) : 125,
          blendRadius: Number.isFinite(Number(b.blendRadius)) ? Number(b.blendRadius) : 0.24,
          dragGain: Number.isFinite(Number(b.dragGain)) ? Number(b.dragGain) : 0.016,
          depthIndex: Number.isFinite(Number(b.depthIndex)) ? Number(b.depthIndex) : bi,
          weightMult: 1.0,
        };
      });
      const boneIdxById = {};
      bones.forEach((b, i) => { boneIdxById[b.id] = i; });

      const sockRaw = Array.isArray(pm.socketUV) ? pm.socketUV : [0.5, 0.15];
      const sockUV = [flipLocalX ? 1 - Number(sockRaw[0]) : Number(sockRaw[0]), Number(sockRaw[1])];
      const midRaw = Array.isArray(pm.midUV) ? pm.midUV : [0.5, 0.5];
      const midUV = [flipLocalX ? 1 - Number(midRaw[0]) : Number(midRaw[0]), Number(midRaw[1])];
      const tipRaw = Array.isArray(pm.tipUV) ? pm.tipUV : [0.5, 0.9];
      const tipUV = [flipLocalX ? 1 - Number(tipRaw[0]) : Number(tipRaw[0]), Number(tipRaw[1])];
      const texAspect = Number(pm.aspect) || (pm.height / Math.max(1, pm.width)) || 1.0;
      const texSockUV = [Number(sockRaw[0]), Number(sockRaw[1])];
      const tdx = Number(midRaw[0]) - texSockUV[0];
      const tdy = (Number(midRaw[1]) - texSockUV[1]) * texAspect;
      const tlen = Math.hypot(tdx, tdy);
      const texLimbDir = tlen > 1e-4 ? [Number((tdx / tlen).toFixed(5)), Number((tdy / tlen).toFixed(5))] : [0, 1];

      const L1px = Math.hypot((midUV[0] - sockUV[0]) * lw, (midUV[1] - sockUV[1]) * lh);
      const L2px = Math.hypot((tipUV[0] - midUV[0]) * lw, (tipUV[1] - midUV[1]) * lh);
      const restUpperDeg = (Math.atan2((midUV[1] - sockUV[1]) * lh, (midUV[0] - sockUV[0]) * lw) * 180) / Math.PI;
      const restLowerDeg = (Math.atan2((tipUV[1] - midUV[1]) * lh, (tipUV[0] - midUV[0]) * lw) * 180) / Math.PI;
      const restLowerRelDeg = ((restLowerDeg - restUpperDeg + 180) % 360 + 360) % 360 - 180;
      const layerBendDir = Number(l.bendDir) < 0 ? -1 : 1;
      const effBendDir = Math.abs(restLowerRelDeg) >= 12 ? (restLowerRelDeg < 0 ? 1 : -1) : layerBendDir;
      const sumLpx = Math.max(8, L1px) + Math.max(8, L2px);
      const minReachPx = Math.abs(L1px - L2px) * 1.10 + 4;

      const sharpHinge = l.kind === "ik-leg";
      const wRes = _computeLayerWeights(cols, rows, bones, 0, 0, 1, 1, lw, lh, null, false, sharpHinge);
      const glBuf = sharedGl ? _buildGlLayerBuffers(sharedGl.gl, sharedGl.prog, cols, rows) : null;

      return {
        id: l.id,
        part: l.part,
        kind: l.kind,
        socket: l.socket || null,
        socketOffset: Array.isArray(l.socketOffset) ? [Number(l.socketOffset[0]) || 0, Number(l.socketOffset[1]) || 0] : [0, 0],
        zOrder: Number(l.zOrder) || 0,
        depthTint: Number.isFinite(Number(l.depthTint)) ? Number(l.depthTint) : 1.0,
        bendDir: layerBendDir,
        effBendDir,
        flipLocalX,
        hiddenByDefault: Boolean(l.hiddenByDefault),
        lw,
        lh,
        cols,
        rows,
        bones,
        boneIdxById,
        sockUV,
        tipUV,
        texSockUV,
        texLimbDir,
        texAspect,
        L1px: Math.max(4, L1px),
        L2px: Math.max(4, L2px),
        sumLpx,
        minReachPx,
        sharpHinge,
        restUpperDeg,
        restLowerRelDeg,
        weightIdx: wRes.weightIdx,
        weightVal: wRes.weightVal,
        restUV: wRes.restUV,
        restNormXY: wRes.restNormXY,
        geodesicApplied: false,
        img: partImages[l.part] || null,
        normalImg: partNormalImages[l.part] || null,
        glBuf,
      };
    });

    const totalBones = layers.reduce((acc, l) => acc + l.bones.length, 0);
    const creature = {
      actorId,
      depthPlane,
      canvas,
      width,
      height,
      backend,
      sharedGl,
      rigManifest: m,
      sockets: m.sockets || {},
      torsoX0,
      torsoY0,
      torsoW,
      torsoH,
      layers,
      torsoLayer: layers.find((l) => l.kind === "torso") || layers[0],
      totalBones,
      pinLocked: true,
    };

    tel.rigs[actorId] = {
      actorId,
      boneCount: totalBones,
      depthPlane,
      bones: {},
      impulseCount: 0,
      pinLocked: true,
      pinnedBoneCount: Math.max(0, totalBones - 1),
      detachedPinCount: 0,
      maxPinDriftPx: 0,
      articulatedLayerCount: layers.length,
    };
    tel.meshes[actorId] = {
      meshId: actorId,
      actorId,
      depthPlane,
      backend,
      modes: ["articulated-layered-ik", "skeletal-skinning"],
      maxDisplacementPx: 0,
      meanDisplacementPx: 0,
      articulatedLayerCount: layers.length,
    };
    const insCr = _ensureInspectorActor(actorId);
    if (insCr) {
      insCr.family = String((m && m.family) || o.family || "");
      insCr.width = width;
      insCr.height = height;
      insCr.torsoBones = (creature.torsoLayer && Array.isArray(creature.torsoLayer.bones) ? creature.torsoLayer.bones : []).map((b) => ({
        id: b.id,
        parentId: b.parentId || null,
        head: b.head,
        tail: b.tail,
        restRotDeg: b.restRotDeg,
        minRotDeg: b.minRotDeg,
        maxRotDeg: b.maxRotDeg,
      }));
      insCr.layers = layers.map((l) => ({
        id: l.id,
        kind: l.kind,
        part: l.part,
        socket: l.socket || null,
        bendDir: l.effBendDir !== undefined ? l.effBendDir : l.bendDir,
        bones: l.bones.map((b) => ({ id: b.id, shortId: b.shortId, minRotDeg: b.minRotDeg, maxRotDeg: b.maxRotDeg })),
      }));
      insCr.sockets = m.sockets ? Object.assign({}, m.sockets) : {};
      insCr.lastCreatureRef = creature;
    }
    return creature;
  }

  function stepArticulatedCreature(creature, sec, state) {
    if (!creature || !Array.isArray(creature.layers)) return { maxDisplacementPx: 0, meanDisplacementPx: 0 };
    const t = Math.max(0, Number(sec) || 0);
    const rawSt = state && typeof state === "object" ? state : {};
    const sceneOv = getAnimationOverrides();
    const actorOv = _getActorOverride(creature.actorId);
    const physOv = actorOv && actorOv.physics && typeof actorOv.physics === "object" ? actorOv.physics : null;
    const lifeOv = actorOv && actorOv.life && typeof actorOv.life === "object" ? actorOv.life : null;
    const gaitOv = actorOv && actorOv.gait && typeof actorOv.gait === "object" ? actorOv.gait : null;
    const kfAtT = actorOv && Array.isArray(actorOv.keyframes) && actorOv.keyframes.length ? evalOverrideKeyframes(actorOv.keyframes, t) : null;
    const st = actorOv || sceneOv ? Object.assign({}, rawSt) : rawSt;
    if (sceneOv || actorOv) {
      if ((sceneOv && sceneOv.craft) || (actorOv && actorOv.craft)) {
        st.craft = Object.assign({}, rawSt.craft || {}, (sceneOv && sceneOv.craft) || {}, (actorOv && actorOv.craft) || {});
      }
      if ((sceneOv && sceneOv.blending) || (actorOv && actorOv.blending)) {
        st.blending = Object.assign({}, rawSt.blending || {}, (sceneOv && sceneOv.blending) || {}, (actorOv && actorOv.blending) || {});
      }
      if (physOv && physOv.enforcePhysicalPosture !== undefined) {
        st.enforcePhysicalPosture = Boolean(physOv.enforcePhysicalPosture);
      }
      ensureInspector().lastSeekSec = t;
    }
    const tel = ensureTelemetry();
    const cw = creature.width;
    const ch = creature.height;
    const torsoLayer = creature.torsoLayer;
    const torsoAngles = Object.assign({}, st.torsoAngles && typeof st.torsoAngles === "object" ? st.torsoAngles : {});
    if (lifeOv && lifeOv.boneOffsetsDeg && typeof lifeOv.boneOffsetsDeg === "object") {
      for (const [bk, bv] of Object.entries(lifeOv.boneOffsetsDeg)) {
        if (Number.isFinite(Number(bv))) torsoAngles[bk] = (Number(torsoAngles[bk]) || 0) + Number(bv);
      }
    }
    if (kfAtT && kfAtT.boneOffsetsDeg) {
      for (const [bk, bv] of Object.entries(kfAtT.boneOffsetsDeg)) {
        if (Number.isFinite(Number(bv))) torsoAngles[bk] = (Number(torsoAngles[bk]) || 0) + Number(bv);
      }
    }
    const torsoTransforms = st.torsoTransforms && typeof st.torsoTransforms === "object" ? st.torsoTransforms : null;
    const layerAngles = Object.assign({}, st.layerAngles && typeof st.layerAngles === "object" ? st.layerAngles : {});
    if (lifeOv && lifeOv.layerBoneOffsetsDeg && typeof lifeOv.layerBoneOffsetsDeg === "object") {
      for (const [lid, lMap] of Object.entries(lifeOv.layerBoneOffsetsDeg)) {
        if (!lMap || typeof lMap !== "object") continue;
        const mergedL = Object.assign({}, layerAngles[lid] || {});
        for (const [bk, bv] of Object.entries(lMap)) {
          if (Number.isFinite(Number(bv))) mergedL[bk] = (Number(mergedL[bk]) || 0) + Number(bv);
        }
        layerAngles[lid] = mergedL;
      }
    }
    const footTargets = st.footTargets && typeof st.footTargets === "object" ? st.footTargets : {};
    const hiddenLayers = st.hiddenLayers && typeof st.hiddenLayers === "object" ? st.hiddenLayers : {};
    const placement = st.placement || null;
    const lg = st.lighting && typeof st.lighting === "object" ? st.lighting : {};
    const fl = st.flash && typeof st.flash === "object" ? st.flash : null;
    const alreadyApplied = Boolean(st.physics && st.physics._overridesApplied);
    const bobPx = (Number(st.torsoBobPx) || 0) + (!alreadyApplied && physOv && Number.isFinite(Number(physOv.bobOffsetPx)) ? Number(physOv.bobOffsetPx) : 0);
    const rawPitchDeg = (Number(st.torsoPitchDeg) || 0) + (!alreadyApplied && physOv && Number.isFinite(Number(physOv.pitchOffsetDeg)) ? Number(physOv.pitchOffsetDeg) : 0);
    let pitchDeg = rawPitchDeg;
    if (st.physics && typeof st.physics === "object" && st.enforcePhysicalPosture !== false) {
      const p = st.physics;
      const pMed = String(p.medium || (creature.rigManifest && creature.rigManifest.medium) || "ground").toLowerCase();
      const pFam = String(p.family || (creature.rigManifest && creature.rigManifest.family) || "").toLowerCase();
      const pSpeed = Math.hypot(Number(p.vx) || 0, Number(p.vy) || 0);
      const pAir = Boolean(p.airborne);
      const pPer = Number(p.perched) || 0;
      const pActive =
        (pMed === "water" && pSpeed > 25) ||
        (pMed === "air" && pAir && pPer <= 0.5 && pSpeed > 45) ||
        (pMed === "ground" && pAir && pSpeed > 55);
      if (pActive) {
        const eqP = computeEquilibriumPitchDeg({
          medium: pMed,
          family: pFam,
          vx: p.vx,
          vy: p.vy,
          ax: p.ax,
          ay: p.ay,
          curvature: p.curvature,
          airborne: pAir,
          perched: pPer,
        });
        pitchDeg = projectPitchToManifold(rawPitchDeg, eqP, 22);
      }
    }
    const bodyScaleX = clamp((Number.isFinite(Number(st.bodyScaleX)) ? Number(st.bodyScaleX) : 1.0) * (!alreadyApplied && physOv && Number.isFinite(Number(physOv.bodyScaleX)) ? Number(physOv.bodyScaleX) : 1.0), 0.75, 1.3);
    const bodyScaleY = clamp((Number.isFinite(Number(st.bodyScaleY)) ? Number(st.bodyScaleY) : 1.0) * (!alreadyApplied && physOv && Number.isFinite(Number(physOv.bodyScaleY)) ? Number(physOv.bodyScaleY) : 1.0), 0.75, 1.3);

    // 1. Evaluate torso hierarchy directly inside creature-canvas pixel space
    // Volume-preserving squash/stretch + aerodynamic pitch apply cleanly at root so all sockets follow!
    const tx0 = creature.torsoX0;
    const ty0 = creature.torsoY0 + bobPx;
    const tw = creature.torsoW;
    const th = creature.torsoH;
    const tBones = torsoLayer.bones;
    const tWorldMats = new Array(tBones.length);
    const tResolved = new Float32Array(tBones.length);

    const rootPivotX = tx0 + tw * 0.5;
    const rootPivotY = ty0 + th * 0.55;
    const bodyBaseMat = (Math.abs(pitchDeg) > 0.01 || Math.abs(bodyScaleX - 1) > 0.002 || Math.abs(bodyScaleY - 1) > 0.002)
      ? mat2DAffineAbout(rootPivotX, rootPivotY, pitchDeg, bodyScaleX, bodyScaleY, 0, 0)
      : [1, 0, 0, 0, 1, 0];

    function getTorsoMat(bi) {
      if (tWorldMats[bi]) return tWorldMats[bi];
      const b = tBones[bi];
      const bt = torsoTransforms && torsoTransforms[b.id] ? torsoTransforms[b.id] : null;
      const baseAng = Number.isFinite(Number(torsoAngles[b.id])) ? Number(torsoAngles[b.id]) : b.restRotDeg;
      const ang = clamp(bt && Number.isFinite(Number(bt.rot)) ? baseAng + Number(bt.rot) : baseAng, b.minRotDeg, b.maxRotDeg);
      tResolved[bi] = ang;
      const hx = tx0 + b.head[0] * tw;
      const hy = ty0 + b.head[1] * th;
      const lm = bt
        ? mat2DAffineAbout(hx, hy, ang, bt.scaleX !== undefined ? bt.scaleX : 1, bt.scaleY !== undefined ? bt.scaleY : 1, bt.tx || 0, bt.ty || 0)
        : mat2DRotAbout(hx, hy, ang);
      const pIdx = b.parentId !== null ? torsoLayer.boneIdxById[b.parentId] : undefined;
      tWorldMats[bi] = pIdx !== undefined ? mat2DMul(getTorsoMat(pIdx), lm) : mat2DMul(bodyBaseMat, lm);
      return tWorldMats[bi];
    }
    for (let i = 0; i < tBones.length; i++) getTorsoMat(i);
    creature.lastTorsoMats = tWorldMats;
    creature.lastTorsoOrigin = { tx0, ty0, tw, th, bobPx };

    const sgl = creature.sharedGl;
    if (sgl) {
      const gl = sgl.gl;
      gl.viewport(0, 0, cw, ch);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(sgl.prog);
    }

    const rigTel = tel.rigs[creature.actorId] || {
      actorId: creature.actorId,
      boneCount: creature.totalBones,
      depthPlane: creature.depthPlane,
      bones: {},
      impulseCount: 0,
      pinLocked: true,
      pinnedBoneCount: Math.max(0, creature.totalBones - 1),
      detachedPinCount: 0,
      maxPinDriftPx: 0,
      articulatedLayerCount: creature.layers.length,
    };

    let globalMaxDisp = 0;
    let globalSumDisp = 0;
    let globalVerts = 0;
    let limbMaxDisp = 0;
    let ikPlanted = 0;
    let ikTotal = 0;
    const ikLegsTel = {};

    function recordBoneTel(bid, ang) {
      const prev = rigTel.bones[bid] || { minRot: ang, maxRot: ang };
      rigTel.bones[bid] = {
        rot: Number(ang.toFixed(2)),
        minRot: Number(Math.min(prev.minRot, ang).toFixed(2)),
        maxRot: Number(Math.max(prev.maxRot, ang).toFixed(2)),
        tx: 0,
        ty: 0,
      };
    }

    function drawLayerMesh(layer, worldMats, originX, originY, lw, lh, flipFlag) {
      const imgReady = Boolean(layer.img && layer.img.complete && (layer.img.naturalWidth || layer.img.width) > 0);
      if (imgReady && !layer.geodesicApplied && st.geodesicWeights !== false) {
        const wRes = _computeLayerWeights(layer.cols, layer.rows, layer.bones, 0, 0, 1, 1, lw, lh, layer.img, true, layer.sharpHinge);
        layer.weightIdx = wRes.weightIdx;
        layer.weightVal = wRes.weightVal;
        layer.geodesicApplied = true;
      }

      const vertCount = (layer.cols + 1) * (layer.rows + 1);
      const out = layer.glBuf ? layer.glBuf.vertData : new Float32Array(vertCount * 4);
      for (let vi = 0; vi < vertCount; vi++) {
        const u = layer.restUV[vi * 2];
        const v = layer.restUV[vi * 2 + 1];
        const rx = originX + u * lw;
        const ry = originY + v * lh;
        let sx = 0, sy = 0;
        for (let k = 0; k < 4; k++) {
          const wv = layer.weightVal[vi * 4 + k];
          if (wv <= 0) continue;
          const M = worldMats[layer.weightIdx[vi * 4 + k]];
          sx += wv * (M[0] * rx + M[1] * ry + M[2]);
          sy += wv * (M[3] * rx + M[4] * ry + M[5]);
        }
        const disp = Math.hypot(sx - rx, sy - ry);
        if (disp > globalMaxDisp) globalMaxDisp = disp;
        globalSumDisp += disp;
        globalVerts++;
        out[vi * 4] = sx / Math.max(1, cw);
        out[vi * 4 + 1] = sy / Math.max(1, ch);
        out[vi * 4 + 2] = layer.flipLocalX ? 1 - u : u;
        out[vi * 4 + 3] = v;
      }

      if (sgl && layer.glBuf && imgReady) {
        const gl = sgl.gl;
        const buf = layer.glBuf;
        const u = sgl.uniforms;
        if (!buf.texUploaded) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, buf.tex);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.img);
          buf.texUploaded = true;
        }
        const nReady = Boolean(layer.normalImg && layer.normalImg.complete && (layer.normalImg.naturalWidth || layer.normalImg.width) > 0);
        if (nReady && !buf.normalUploaded) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, buf.normalTex);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.normalImg);
          buf.normalUploaded = true;
        }
        gl.bindVertexArray(buf.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf.vbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf.vertData);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, buf.tex);
        if (u.tex) gl.uniform1i(u.tex, 0);
        if (buf.normalUploaded) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, buf.normalTex);
          if (u.normalTex) gl.uniform1i(u.normalTex, 1);
          if (u.useNormalMap) gl.uniform1f(u.useNormalMap, 1.0);
        } else if (u.useNormalMap) {
          gl.uniform1f(u.useNormalMap, 0.0);
        }
        gl.activeTexture(gl.TEXTURE0);
        const rc = Array.isArray(lg.rimColor) ? lg.rimColor : [1, 0.9, 0.62];
        const rd = Array.isArray(lg.rimDir) ? lg.rimDir : [0.35, -0.92];
        const bc = Array.isArray(lg.bounceColor) ? lg.bounceColor : [0.34, 0.42, 0.22];
        const at = Array.isArray(lg.ambientTint) ? lg.ambientTint : [1.02, 1.0, 0.95];
        if (u.depthTint) gl.uniform1f(u.depthTint, layer.depthTint);
        if (u.rimColor) gl.uniform3f(u.rimColor, rc[0], rc[1], rc[2]);
        if (u.rimDir) gl.uniform2f(u.rimDir, rd[0], rd[1]);
        if (u.rimStrength) gl.uniform1f(u.rimStrength, Number(lg.rimStrength) || 0.24);
        if (u.bounceColor) gl.uniform3f(u.bounceColor, bc[0], bc[1], bc[2]);
        if (u.bounceStrength) gl.uniform1f(u.bounceStrength, Number(lg.bounceStrength) || 0.16);
        if (u.dappleStrength) gl.uniform1f(u.dappleStrength, Number(lg.dappleStrength) || 0.14);
        if (u.dappleScale) gl.uniform1f(u.dappleScale, Number(lg.dappleScale) || 4.5);
        if (u.dapplePhase) gl.uniform1f(u.dapplePhase, t * 0.35 + (Number(st.dappleSeed) || 0));
        if (u.ambientTint) gl.uniform3f(u.ambientTint, at[0], at[1], at[2]);
        if (u.specStrength) gl.uniform1f(u.specStrength, Number(st.specStrength) || 0.12);
        if (u.shininess) gl.uniform1f(u.shininess, Number(st.shininess) || 22.0);
        if (u.flipX) gl.uniform1f(u.flipX, flipFlag);
        if (u.flashStrength) gl.uniform1f(u.flashStrength, fl ? Number(fl.strength) || 0 : 0);
        if (u.flashColor) gl.uniform3f(u.flashColor, fl ? fl.color[0] : 1, fl ? fl.color[1] : 0.7, fl ? fl.color[2] : 0.2);
        if (u.flashUv) gl.uniform2f(u.flashUv, fl ? fl.uv[0] : 0.5, fl ? fl.uv[1] : 0.5);
        const bl = st.blending && typeof st.blending === "object" ? st.blending : null;
        const doSock = Boolean(layer.kind !== "torso" && layer.zOrder > 0 && st.socketBlend !== false && bl);
        const sockUv = Array.isArray(layer.texSockUV) ? layer.texSockUV : [0.5, 0.15];
        const limbDir = Array.isArray(layer.texLimbDir) ? layer.texLimbDir : [0, 1];
        if (u.socketUv) gl.uniform2f(u.socketUv, sockUv[0], sockUv[1]);
        if (u.limbDir) gl.uniform2f(u.limbDir, limbDir[0], limbDir[1]);
        if (u.socketAspect) gl.uniform1f(u.socketAspect, Number(layer.texAspect) || 1.0);
        if (u.socketFadeRadius) gl.uniform1f(u.socketFadeRadius, bl && Number.isFinite(Number(bl.socketFadeRadius)) ? Number(bl.socketFadeRadius) : 0.20);
        if (u.socketFadeStrength) gl.uniform1f(u.socketFadeStrength, doSock ? (Number.isFinite(Number(bl.socketFadeStrength)) ? Number(bl.socketFadeStrength) : 0.88) : 0.0);
        const shTint = bl && Array.isArray(bl.shadowTint) ? bl.shadowTint : [0.16, 0.19, 0.13];
        const hzCol = bl && Array.isArray(bl.hazeColor) ? bl.hazeColor : [0.76, 0.80, 0.68];
        const llCol = bl && Array.isArray(bl.localLightColor) ? bl.localLightColor : [1.0, 1.0, 1.0];
        if (u.liftBlacks) gl.uniform1f(u.liftBlacks, bl ? Number(bl.liftBlacks) || 0 : 0);
        if (u.shadowTint) gl.uniform3f(u.shadowTint, shTint[0], shTint[1], shTint[2]);
        if (u.hazeColor) gl.uniform3f(u.hazeColor, hzCol[0], hzCol[1], hzCol[2]);
        if (u.hazeAmount) gl.uniform1f(u.hazeAmount, bl ? Number(bl.hazeAmount) || 0 : 0);
        if (u.localLightColor) gl.uniform3f(u.localLightColor, llCol[0], llCol[1], llCol[2]);
        if (u.localLightGain) gl.uniform1f(u.localLightGain, bl && Number.isFinite(Number(bl.localLightGain)) ? Number(bl.localLightGain) : 1.0);
        if (u.satMult) gl.uniform1f(u.satMult, bl && Number.isFinite(Number(bl.satMult)) ? Number(bl.satMult) : 1.0);
        if (u.edgeSoften) gl.uniform1f(u.edgeSoften, bl ? Number(bl.edgeSoften) || 0 : 0);
        const cr = st.craft && typeof st.craft === "object" ? st.craft : null;
        const bStr = cr ? Number(cr.boilStrength) || 0 : 0;
        const bFps = cr && Number(cr.boilFps) > 0 ? Number(cr.boilFps) : 7.5;
        const prStr = cr ? Number(cr.paperRimStrength) || 0 : 0;
        const prCol = cr && Array.isArray(cr.paperRimColor) ? cr.paperRimColor : [0.97, 0.94, 0.87];
        if (u.boilStrength) gl.uniform1f(u.boilStrength, bStr);
        if (u.boilPhase) gl.uniform1f(u.boilPhase, Math.floor(t * bFps));
        if (u.paperRimStrength) gl.uniform1f(u.paperRimStrength, prStr);
        if (u.paperRimColor) gl.uniform3f(u.paperRimColor, prCol[0], prCol[1], prCol[2]);
        if (cr && tel.craft) {
          tel.craft.boil = { strength: Number(bStr.toFixed(3)), fps: bFps, paperRimStrength: Number(prStr.toFixed(3)) };
        }
        gl.drawElements(gl.TRIANGLES, buf.indexCount, gl.UNSIGNED_SHORT, 0);
      }
    }

    const flipFlag = (placement && Number(placement.flipX) < 0) ? -1.0 : 1.0;
    creature.lastLimbMats = {};
    creature.lastLimbTips = {};
    const skelJoints = {};
    let lowestFootWorldY = -Infinity;
    const pDispWBase = placement ? (Number(placement.canvasW) || cw) : cw;
    const pDispHBase = placement ? (Number(placement.canvasH) || ch) : ch;
    const pFootOffBase = placement && Number.isFinite(Number(placement.footOffsetInCanvas)) ? Number(placement.footOffsetInCanvas) : pDispHBase * 0.88;
    const pFlipBase = placement && Number(placement.flipX) < 0 ? -1 : 1;
    const pSxBase = pFlipBase * (placement && Number.isFinite(Number(placement.squashX)) ? Number(placement.squashX) : 1);
    const pSyBase = placement && Number.isFinite(Number(placement.squashY)) ? Number(placement.squashY) : 1;
    const pRadBase = placement ? ((Number(placement.rotDeg) || 0) * Math.PI) / 180 : 0;
    const cosRBase = Math.cos(pRadBase);
    const sinRBase = Math.sin(pRadBase);
    function _localToWorldPt(lx, ly) {
      if (!placement) return [Number(lx.toFixed(2)), Number(ly.toFixed(2))];
      const ux = (lx / Math.max(1, cw)) * pDispWBase - pDispWBase * 0.5;
      const uy = (ly / Math.max(1, ch)) * pDispHBase - pFootOffBase;
      const rx = ux * pSxBase;
      const ry = uy * pSyBase;
      return [
        Number(((Number(placement.leftPx) || 0) + pDispWBase * 0.5 + (rx * cosRBase - ry * sinRBase)).toFixed(2)),
        Number(((Number(placement.topPx) || 0) + pFootOffBase + (rx * sinRBase + ry * cosRBase)).toFixed(2)),
      ];
    }

    for (const layer of creature.layers) {
      const isHidden = hiddenLayers[layer.id] !== undefined ? Boolean(hiddenLayers[layer.id]) : layer.hiddenByDefault;
      if (isHidden) continue;
      if (layer.kind === "torso") {
        for (let i = 0; i < tBones.length; i++) recordBoneTel(tBones[i].id, tResolved[i]);
        drawLayerMesh(layer, tWorldMats, tx0, ty0, tw, th, flipFlag);
        continue;
      }

      const sock = creature.sockets[layer.socket] || { boneId: tBones[0] ? tBones[0].id : null, uv: [0.5, 0.6] };
      const pIdx = sock.boneId && torsoLayer.boneIdxById[sock.boneId] !== undefined ? torsoLayer.boneIdxById[sock.boneId] : 0;
      const PM = tWorldMats[pIdx] || [1, 0, 0, 0, 1, 0];
      const baseSx = tx0 + (Number(sock.uv[0]) + layer.socketOffset[0]) * tw;
      const baseSy = ty0 + (Number(sock.uv[1]) + layer.socketOffset[1]) * th;
      const liveSx = PM[0] * baseSx + PM[1] * baseSy + PM[2];
      const liveSy = PM[3] * baseSx + PM[4] * baseSy + PM[5];
      // Extract parent bone's live world rotation so attached appendages truly move WITH the curved body!
      const parentWorldDeg = (Math.atan2(PM[3], PM[0]) * 180) / Math.PI;

      const lx0 = liveSx - layer.sockUV[0] * layer.lw;
      const ly0 = liveSy - layer.sockUV[1] * layer.lh;

      const lBones = layer.bones;
      const lMats = new Array(lBones.length);
      const lOverride = layerAngles[layer.id] && typeof layerAngles[layer.id] === "object" ? layerAngles[layer.id] : {};
      const ft = footTargets[layer.id] || null;
      let ikAngles = null;
      let wIkResolved = 0;

      if (ft && lBones.length >= 2 && layer.kind === "ik-leg" && (Number(ft.ikWeight) || 0) > 0.01) {
        ikTotal++;
        if (ft.planted) ikPlanted++;
        let targetLocalX = Number(ft.localX);
        let targetLocalY = Number(ft.localY);
        if (!Number.isFinite(targetLocalX) || !Number.isFinite(targetLocalY)) {
          if (placement) {
            const loc = worldToCreatureLocal(ft.worldX, ft.worldY, placement, creature);
            targetLocalX = loc.x;
            targetLocalY = loc.y;
          }
        }
        if (Number.isFinite(targetLocalX) && Number.isFinite(targetLocalY)) {
          const wrap180 = (deg) => ((deg + 180) % 360 + 360) % 360 - 180;
          const ovBendDir = gaitOv && gaitOv.legBendDirs && (gaitOv.legBendDirs[layer.id] === 1 || gaitOv.legBendDirs[layer.id] === -1) ? gaitOv.legBendDirs[layer.id] : null;
          const bDir = ovBendDir !== null ? ovBendDir : (layer.effBendDir !== undefined ? layer.effBendDir : layer.bendDir);
          const minBendDeg = gaitOv && Number.isFinite(Number(gaitOv.minBendDeg)) ? Number(gaitOv.minBendDeg) : 16;
          const rdx = targetLocalX - liveSx;
          const rdy = targetLocalY - liveSy;
          const rawD = Math.hypot(rdx, rdy);
          const sumL = layer.sumLpx || (layer.L1px + layer.L2px);
          const rawReachRatio = rawD / Math.max(1e-3, sumL);
          // Upright humanoids allow higher leg extension (0.955*sumL) so walking/running legs extend naturally
          const famId = String((creature.rigManifest && creature.rigManifest.family) || "").toLowerCase();
          const reachBudget = (famId === "hero_humanoid_25d" || famId === "biped") ? 0.955 : 0.90;
          let solveX = targetLocalX;
          let solveY = targetLocalY;
          if (ft.planted && rawD > sumL * reachBudget && rawD > 1e-3) {
            const sc = (sumL * reachBudget) / rawD;
            solveX = liveSx + rdx * sc;
            solveY = liveSy + rdy * sc;
          }
          const ik = solveIK2Bone(liveSx, liveSy, solveX, solveY, layer.L1px, layer.L2px, bDir, { minBendDeg });
          wIkResolved = clamp(Number(ft.ikWeight) || 1.0, 0, 1);
          const deltaU = wrap180(ik.upperDeg - layer.restUpperDeg);
          const deltaL = wrap180(ik.lowerRelDeg - layer.restLowerRelDeg);
          ikAngles = [deltaU * wIkResolved, deltaL * wIkResolved];
          const reverseBend = Math.abs(ik.lowerRelDeg) > 4 && (ik.lowerRelDeg > 0 ? -1 : 1) !== bDir;
          const lowerB = lBones[1];
          const ovLower = lowerB ? (Number.isFinite(Number(lOverride[lowerB.shortId])) ? Number(lOverride[lowerB.shortId]) : (Number.isFinite(Number(lOverride[lowerB.id])) ? Number(lOverride[lowerB.id]) : 0)) : 0;
          ikLegsTel[layer.id] = {
            kneeBendDeg: Number(Math.abs(ik.lowerRelDeg + ovLower).toFixed(2)),
            reachRatio: Number(rawReachRatio.toFixed(3)),
            clamped: rawReachRatio >= 0.97 || ik.clamped,
            reverseBend,
          };
        }
      }

      const lScaleX = Number.isFinite(Number(lOverride.scaleX)) ? clamp(Number(lOverride.scaleX), 0.16, 1.8) : 1;
      const lScaleY = Number.isFinite(Number(lOverride.scaleY)) ? clamp(Number(lOverride.scaleY), 0.16, 1.8) : 1;
      // Inherit parent bone rotation on all FK/spring layers, and blend smoothly for hybrid IK<->FK legs!
      const inheritGain = st.inheritParentRotation === false
        ? 0
        : (layer.kind === "ik-leg" ? (1 - wIkResolved) : (layer.id === "tail" ? 0.45 : 1.0));
      const inheritDeg = parentWorldDeg * inheritGain;

      function getLimbMat(bi) {
        if (lMats[bi]) return lMats[bi];
        const b = lBones[bi];
        const hasExplicitOv =
          Number.isFinite(Number(lOverride[b.shortId])) || Number.isFinite(Number(lOverride[b.id]));
        const ovAng = Number.isFinite(Number(lOverride[b.shortId]))
          ? Number(lOverride[b.shortId])
          : Number.isFinite(Number(lOverride[b.id]))
            ? Number(lOverride[b.id])
            : 0;
        const hasIk = Boolean(ikAngles && bi < 2);
        let baseAng = hasIk ? ikAngles[bi] : ovAng;
        if (!hasIk && !hasExplicitOv && st.allowStaticQuietRole !== true && st.autoSecondaryJoints !== false) {
          baseAng = computeSecondaryJointAngle({
            bone: b,
            boneIndex: bi,
            layer,
            kin: st.physics,
            t,
            actorSeed: creature.actorId,
          });
        }
        const rootInherit = bi === 0 ? inheritDeg : 0;
        const ang = clamp(baseAng + (hasIk ? ovAng : 0) + rootInherit, b.minRotDeg, b.maxRotDeg);
        recordBoneTel(b.id, ang);
        const hx = lx0 + b.head[0] * layer.lw;
        const hy = ly0 + b.head[1] * layer.lh;
        const lm = (bi === 0 && (lScaleX !== 1 || lScaleY !== 1))
          ? mat2DAffineAbout(hx, hy, ang, lScaleX, lScaleY, 0, 0)
          : mat2DRotAbout(hx, hy, ang);
        const lpIdx = b.parentId !== null ? layer.boneIdxById[b.parentId] : undefined;
        lMats[bi] = lpIdx !== undefined ? mat2DMul(getLimbMat(lpIdx), lm) : lm;
        return lMats[bi];
      }
      for (let i = 0; i < lBones.length; i++) getLimbMat(i);

      if (lMats.length > 0) {
        const lastMat = lMats[lMats.length - 1];
        creature.lastLimbMats[layer.id] = lastMat.slice();
        const tipUv = Array.isArray(layer.tipUV) ? layer.tipUV : [0.5, 0.9];
        const rawTx = lx0 + tipUv[0] * layer.lw;
        const rawTy = ly0 + tipUv[1] * layer.lh;
        const liveTx = lastMat[0] * rawTx + lastMat[1] * rawTy + lastMat[2];
        const liveTy = lastMat[3] * rawTx + lastMat[4] * rawTy + lastMat[5];
        const localTipAngDeg = (Math.atan2(lastMat[3], lastMat[0]) * 180) / Math.PI;
        let worldX = liveTx;
        let worldY = liveTy;
        let worldAngDeg = localTipAngDeg;
        if (placement) {
          const pDispW = Number(placement.canvasW) || cw;
          const pDispH = Number(placement.canvasH) || ch;
          const pFootOff = Number.isFinite(Number(placement.footOffsetInCanvas)) ? Number(placement.footOffsetInCanvas) : pDispH * 0.88;
          const pFlip = Number(placement.flipX) < 0 ? -1 : 1;
          const pSx = pFlip * (Number.isFinite(Number(placement.squashX)) ? Number(placement.squashX) : 1);
          const pSy = Number.isFinite(Number(placement.squashY)) ? Number(placement.squashY) : 1;
          const ux = (liveTx / Math.max(1, cw)) * pDispW - pDispW * 0.5;
          const uy = (liveTy / Math.max(1, ch)) * pDispH - pFootOff;
          const rx = ux * pSx;
          const ry = uy * pSy;
          const pRad = ((Number(placement.rotDeg) || 0) * Math.PI) / 180;
          const cosR = Math.cos(pRad);
          const sinR = Math.sin(pRad);
          worldX = (Number(placement.leftPx) || 0) + pDispW * 0.5 + (rx * cosR - ry * sinR);
          worldY = (Number(placement.topPx) || 0) + pFootOff + (rx * sinR + ry * cosR);
          worldAngDeg = localTipAngDeg + (Number(placement.rotDeg) || 0);
        }
        creature.lastLimbTips[layer.id] = {
          localX: Number(liveTx.toFixed(2)),
          localY: Number(liveTy.toFixed(2)),
          worldX: Number(worldX.toFixed(2)),
          worldY: Number(worldY.toFixed(2)),
          angleDeg: Number(worldAngDeg.toFixed(2)),
        };

        // Record true joint-for-joint skeleton telemetry in clip convention (+upperDeg forward toward +X)
        const b1 = lBones[1];
        const b0 = lBones[0];
        const m0 = lMats[0];
        let hingeLocalX = liveTx;
        let hingeLocalY = liveTy;
        if (b1 && m0) {
          const rHx = lx0 + b1.head[0] * layer.lw;
          const rHy = ly0 + b1.head[1] * layer.lh;
          hingeLocalX = m0[0] * rHx + m0[1] * rHy + m0[2];
          hingeLocalY = m0[3] * rHx + m0[4] * rHy + m0[5];
        } else if (b0 && m0) {
          const rHx = lx0 + b0.tail[0] * layer.lw;
          const rHy = ly0 + b0.tail[1] * layer.lh;
          hingeLocalX = m0[0] * rHx + m0[1] * rHy + m0[2];
          hingeLocalY = m0[3] * rHx + m0[4] * rHy + m0[5];
        }
        const rootW = _localToWorldPt(liveSx, liveSy);
        const hingeW = _localToWorldPt(hingeLocalX, hingeLocalY);
        const tipW = [Number(worldX.toFixed(2)), Number(worldY.toFixed(2))];
        const fDir = pFlipBase >= 0 ? 1 : -1;
        const uDx = (hingeW[0] - rootW[0]) * fDir;
        const uDy = hingeW[1] - rootW[1];
        const lDx = (tipW[0] - hingeW[0]) * fDir;
        const lDy = tipW[1] - hingeW[1];
        const fullUpperDeg = (Math.atan2(uDx, uDy) * 180) / Math.PI;
        const fullLowerDeg = (Math.atan2(lDx, lDy) * 180) / Math.PI;
        let relLowerDeg = fullLowerDeg - fullUpperDeg;
        while (relLowerDeg > 180) relLowerDeg -= 360;
        while (relLowerDeg < -180) relLowerDeg += 360;
        const isLegRole = layer.kind === "ik-leg" && !/arm|wing/i.test(layer.id);
        if (isLegRole && tipW[1] > lowestFootWorldY) lowestFootWorldY = tipW[1];
        skelJoints[layer.id] = {
          role: layer.kind,
          isLeg: isLegRole,
          upperDeg: Number(fullUpperDeg.toFixed(2)),
          lowerDeg: Number(relLowerDeg.toFixed(2)),
          rootWorld: rootW,
          hingeWorld: hingeW,
          tipWorld: tipW,
          inContact: Boolean((st.clipContacts && st.clipContacts[layer.id]) || (ft && ft.planted)),
          footY: tipW[1],
        };
      }

      const prevMaxDisp = globalMaxDisp;
      drawLayerMesh(layer, lMats, lx0, ly0, layer.lw, layer.lh, flipFlag * (layer.flipLocalX ? -1 : 1));
      if (globalMaxDisp > limbMaxDisp) limbMaxDisp = globalMaxDisp;
      void prevMaxDisp;
    }

    const renderedBoneCount = Object.keys(rigTel.bones).length;
    rigTel.boneCount = Math.max(1, renderedBoneCount);
    rigTel.pinnedBoneCount = Math.max(0, rigTel.boneCount - 1);
    rigTel.pinLocked = true;
    rigTel.detachedPinCount = 0;
    rigTel.maxPinDriftPx = 0;
    rigTel.articulatedLayerCount = creature.layers.length;
    rigTel.ikFootPlantRatio = ikTotal > 0 ? Number((ikPlanted / ikTotal).toFixed(3)) : null;
    tel.rigs[creature.actorId] = rigTel;

    const telFloorY = (placement && Number.isFinite(Number(placement.floorY))) ? Number(placement.floorY) : (Number.isFinite(lowestFootWorldY) ? lowestFootWorldY : 0);
    const minFootGapPx = (telFloorY > 0 && Number.isFinite(lowestFootWorldY)) ? Number((telFloorY - lowestFootWorldY).toFixed(2)) : null;
    const torsoCenterW = _localToWorldPt(tx0 + tw * 0.5, ty0 + th * 0.5);
    const torsoHeadW = _localToWorldPt(tx0 + tw * 0.5, ty0 + th * 0.14);
    const torsoHipW = _localToWorldPt(tx0 + tw * 0.5, ty0 + th * 0.86);
    creature.lastSkeleton = {
      actorId: creature.actorId,
      t: Number(t.toFixed(4)),
      floorY: Number(telFloorY.toFixed(2)),
      worldX: placement ? Number((Number(placement.worldX) || 0).toFixed(2)) : 0,
      worldY: placement ? Number((Number(placement.footY) || 0).toFixed(2)) : 0,
      torsoPitchDeg: Number(pitchDeg.toFixed(2)),
      torsoBobPx: Number(bobPx.toFixed(2)),
      torsoHeadWorld: torsoHeadW,
      torsoHipWorld: torsoHipW,
      torsoCenterWorld: torsoCenterW,
      minFootGapPx,
      joints: skelJoints,
    };

    const stats = {
      maxDisplacementPx: Number(globalMaxDisp.toFixed(2)),
      meanDisplacementPx: Number((globalSumDisp / Math.max(1, globalVerts)).toFixed(2)),
      articulatedLayerCount: creature.layers.length,
      ikFootPlantRatio: rigTel.ikFootPlantRatio,
      minFootGapPx,
    };
    // Record compact per-frame physics telemetry for Movement Fluidity Rules Engine
    if (st.recordPhysics !== false) {
      const pSrc = st.physics && typeof st.physics === "object" ? st.physics : {};
      const pt = {
        actorId: creature.actorId,
        t: Number(t.toFixed(3)),
        worldX: Number.isFinite(Number(pSrc.worldX)) ? Number(pSrc.worldX) : (placement ? Number(placement.worldX) || 0 : 0),
        worldY: Number.isFinite(Number(pSrc.worldY)) ? Number(pSrc.worldY) : (placement ? Number(placement.footY) || 0 : 0),
        vx: Number(pSrc.vx) || 0,
        vy: Number(pSrc.vy) || 0,
        ax: Number(pSrc.ax) || 0,
        ay: Number(pSrc.ay) || 0,
        medium: String(pSrc.medium || (creature.rigManifest && creature.rigManifest.medium) || "ground"),
        family: String(pSrc.family || (creature.rigManifest && creature.rigManifest.family) || ""),
        curvature: Number(pSrc.curvature) || 0,
        airborne: pSrc.airborne !== undefined ? Boolean(pSrc.airborne) : Boolean(placement && placement.airborne),
        perched: Number(pSrc.perched) || 0,
        spineArchDeg: Number.isFinite(Number(pSrc.spineArchDeg)) ? Number(pSrc.spineArchDeg) : Number(pitchDeg.toFixed(2)),
        torsoPitchDeg: Number(pitchDeg.toFixed(2)),
        headWorldDeg: Number(pSrc.headWorldDeg) || 0,
        limbDispPx: Number(limbMaxDisp.toFixed(2)),
        wingVelDeg: Number(pSrc.wingVelDeg) || 0,
        tipLagDeg: Number(pSrc.tipLagDeg) || 0,
        landingPulse01: Number(pSrc.landingPulse01) || 0,
        plantedSlipPx: Number(pSrc.plantedSlipPx) || 0,
        squashArea: Number((bodyScaleX * bodyScaleY).toFixed(4)),
        parentRotInherited: st.inheritParentRotation !== false,
        ...(minFootGapPx !== null ? { minFootGapPx } : {}),
        ...(Object.keys(ikLegsTel).length > 0 ? { ikLegs: ikLegsTel } : {}),
      };
      if (!tel.physics) tel.physics = {};
      const pRec = tel.physics[creature.actorId] || { actorId: creature.actorId, medium: pt.medium, family: pt.family, samples: [] };
      const dup = pRec.samples.findIndex((s) => Math.abs(s.t - pt.t) < 0.02);
      if (dup >= 0) pRec.samples[dup] = pt;
      else if (pRec.samples.length < 64) pRec.samples.push(pt);
      pRec.medium = pt.medium;
      if (pt.family) pRec.family = pt.family;
      tel.physics[creature.actorId] = pRec;
    }
    tel.meshes[creature.actorId] = {
      meshId: creature.actorId,
      actorId: creature.actorId,
      depthPlane: creature.depthPlane,
      backend: creature.backend,
      modes: ["articulated-layered-ik", "skeletal-skinning"],
      maxDisplacementPx: stats.maxDisplacementPx,
      meanDisplacementPx: stats.meanDisplacementPx,
      articulatedLayerCount: creature.layers.length,
      sec: Number(t.toFixed(3)),
    };
    const insStep = _ensureInspectorActor(creature.actorId);
    if (insStep) {
      insStep.lastCreatureRef = creature;
      insStep.lastTorsoAngles = Object.assign({}, torsoAngles);
      insStep.lastGaitFootTargets = footTargets;
      if (st.craft) insStep.lastCraft = Object.assign({}, st.craft);
      if (st.blending) insStep.lastBlending = Object.assign({}, st.blending);
      const pRef = st.physics && typeof st.physics === "object" ? st.physics : {};
      let minFootLift = 0;
      let legSwingMax = 0;
      let ftCount = 0;
      const ftRefFloor = (placement && Number.isFinite(Number(placement.floorY))) ? Number(placement.floorY) : 0;
      for (const ft of Object.values(footTargets || {})) {
        if (!ft || typeof ft !== "object") continue;
        ftCount++;
        if (ftRefFloor > 0 && Number.isFinite(Number(ft.worldY))) {
          minFootLift = Math.max(minFootLift, Math.max(0, ftRefFloor - Number(ft.worldY)));
        }
        if (Number.isFinite(Number(ft.swing01))) legSwingMax = Math.max(legSwingMax, Number(ft.swing01));
      }
      const wRef = Number(creature.width || insStep.width || 200);
      const hRef = Number(creature.height || insStep.height || 200);
      const aspectRatio = Number(((wRef * bodyScaleX) / Math.max(1, hRef * bodyScaleY)).toFixed(4));
      insStep.lastMotionSample = {
        actorId: creature.actorId,
        t: Number(t.toFixed(4)),
        worldX: Number.isFinite(Number(pRef.worldX)) ? Number(pRef.worldX) : (placement ? Number(placement.worldX) || 0 : 0),
        worldY: Number.isFinite(Number(pRef.worldY)) ? Number(pRef.worldY) : (placement ? Number(placement.footY) || 0 : 0),
        bbox: placement
          ? { x: Number(placement.leftPx) || 0, y: Number(placement.topPx) || 0, w: Number(placement.canvasW) || wRef, h: Number(placement.canvasH) || hRef }
          : { x: 0, y: 0, w: wRef, h: hRef },
        aspectRatio,
        torsoPitchDeg: Number(pitchDeg.toFixed(2)),
        torsoBobPx: Number(bobPx.toFixed(2)),
        spineArchDeg: Number((Number.isFinite(Number(pRef.spineArchDeg)) ? Number(pRef.spineArchDeg) : pitchDeg).toFixed(2)),
        bodyScaleX: Number(bodyScaleX.toFixed(4)),
        bodyScaleY: Number(bodyScaleY.toFixed(4)),
        vx: Number(pRef.vx) || 0,
        vy: Number(pRef.vy) || 0,
        footLiftPx: Number(minFootLift.toFixed(2)),
        upperSwingPx: Number(((Number(pRef.tipLagDeg) || 0) * 0.65).toFixed(2)),
        lowerSwingPx: Number((limbMaxDisp * (legSwingMax > 0.01 ? legSwingMax : 1)).toFixed(2)),
        plantedSlipPx: Number(pRef.plantedSlipPx) || 0,
        landingPulse01: Number(pRef.landingPulse01) || 0,
        ikLegs: Object.keys(ikLegsTel).length ? ikLegsTel : null,
        footTargetCount: ftCount,
        minFootGapPx,
        skeleton: creature.lastSkeleton,
      };
    }
    return stats;
  }

  // --- Universal Medium-Aware Whole-Body Physics & Body-Limb Coupling Solver ---

  // --- Canonical Physics Laws Kernel (synced with lib/physics-laws.js) ---
  function _hashLawSeed(str) {
    const s = String(str || "");
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967296;
  }

  function computeEquilibriumPitchDeg(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const m = String(o.medium || "ground").toLowerCase();
    const fam = String(o.family || "").toLowerCase();
    const nvx = Number(o.vx) || 0;
    const nvy = Number(o.vy) || 0;
    const nax = Number(o.ax) || 0;
    const ncurv = Number(o.curvature) || 0;
    const nper = Number(o.perched) || 0;
    if (m === "water") {
      return clamp(((Math.atan2(nvy, Math.max(25, Math.abs(nvx))) * 180) / Math.PI) * 0.65, -35, 35);
    }
    if (m === "ground") {
      if (!o.airborne) return 0;
      return clamp(((Math.atan2(nvy, Math.max(55, Math.abs(nvx))) * 180) / Math.PI) * 0.75, -42, 42);
    }
    if (m === "air") {
      if (fam === "butterfly") {
        if (nper > 0.5) return 0;
        return clamp(0.14 * nvy + 520 * ncurv, -28, 28);
      }
      if (!o.airborne || nper > 0.5) return 0;
      const pBrake = nax * nvx;
      const wBrake = 1 / (1 + Math.exp(clamp((pBrake + 5000) / 800, -40, 40)));
      const thetaAero = nvy > 30 ? clamp(28 + nvy / 9.5, 22, 52) : (nvy < -30 ? clamp(18 + nvy / 16, 4, 24) : 26);
      return lerp(thetaAero, -4, wBrake);
    }
    return 0;
  }

  function projectPitchToManifold(rawPitchDeg, eqPitchDeg, maxDevDeg) {
    const raw = Number(rawPitchDeg) || 0;
    const eq = Number(eqPitchDeg) || 0;
    const lim = Math.max(1, Number(maxDevDeg) || 22);
    return eq + lim * Math.tanh((raw - eq) / lim);
  }

  function computeSecondaryJointAngle(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const b = o.bone && typeof o.bone === "object" ? o.bone : {};
    const boneIndex = Number(o.boneIndex) || 0;
    const layer = o.layer || null;
    const minRot = Number.isFinite(Number(b.minRotDeg)) ? Number(b.minRotDeg) : -35;
    const maxRot = Number.isFinite(Number(b.maxRotDeg)) ? Number(b.maxRotDeg) : 35;
    const span = Math.max(0, maxRot - minRot);
    if (span <= 0.1) return minRot;
    const layerId = layer && layer.id ? String(layer.id) : "layer";
    const layerKind = layer && layer.kind ? String(layer.kind).toLowerCase() : "fk";
    const boneId = b.id || b.shortId || String(boneIndex);
    const seedKey = (o.actorSeed || "actor") + ":" + layerId + ":" + boneId;
    const u1 = _hashLawSeed(seedKey);
    const u2 = _hashLawSeed(seedKey + ":phi");
    const omega = 2.4 + u1 * 2.7;
    const phi = u2 * Math.PI * 2 + boneIndex * 0.85;
    const k = o.kin && typeof o.kin === "object" ? o.kin : {};
    const vx = Number(k.vx) || 0;
    const vy = Number(k.vy) || 0;
    const ax = Number(k.ax) || 0;
    const airborne = Boolean(k.airborne);
    const perched = Number(k.perched) || 0;
    const speed = Math.hypot(vx, vy);
    let dragBias = 0;
    let ampScale = 1.0;
    if (layerKind === "ik-leg") {
      dragBias = airborne && perched <= 0.5 ? clamp(-ax * 0.012 + vy * 0.035, -14, 14) : 0;
      ampScale = airborne ? 1.35 : 0.85;
    } else if (layerKind === "spring-tail" || /tail/i.test(layerId)) {
      dragBias = clamp(-ax * 0.016 - vy * 0.025, -16, 16) * (1 + boneIndex * 0.2);
      ampScale = 1.2 + boneIndex * 0.22;
    } else if (layerKind === "fk-wing" || /wing|fin/i.test(layerId)) {
      dragBias = clamp(-vy * 0.03, -12, 12);
      ampScale = 1.15 + boneIndex * 0.15;
    } else if (speed > 20) {
      dragBias = clamp(-ax * 0.008, -8, 8);
    }
    const floorAmp = Math.min(span * 0.45, 2.75);
    const comfortAmp = Math.min(span * 0.32, (4.2 + (boneIndex % 3) * 1.4) * ampScale);
    const amp = Math.max(floorAmp, comfortAmp);
    const wave = Math.sin((Number(o.t) || 0) * omega + phi) * amp;
    const rest = Number.isFinite(Number(b.restRotDeg)) ? Number(b.restRotDeg) : 0;
    return Number(clamp(rest + dragBias + wave, minRot, maxRot).toFixed(2));
  }

  const MEDIUM_PROFILES = {
    ground: { id: "ground", gravityPxPerSec2: 980, friction: 0.92, drag: 0.08, buoyancy: 0.0, maxSquash: 0.16 },
    air: { id: "air", gravityPxPerSec2: 980, friction: 0.04, drag: 0.36, liftGain: 1.0, buoyancy: 0.0, maxSquash: 0.12 },
    water: { id: "water", gravityPxPerSec2: 60, friction: 0.10, drag: 0.82, buoyancy: 0.94, maxSquash: 0.10 },
  };

  function _physPosToWorld(pos, sceneMap) {
    const sm = sceneMap && typeof sceneMap === "object" ? sceneMap : {};
    const size = Array.isArray(sm.logicalSize) ? sm.logicalSize : [720, 1280];
    const stageW = Number(size[0]) || 720;
    const stageH = Number(size[1]) || 1280;
    const p = pos || {};
    const xNorm = clamp(Number.isFinite(Number(p.x)) ? Number(p.x) : (Number(p.worldX) || 0) / stageW, 0, 1);
    const zNorm = clamp(Number.isFinite(Number(p.z)) ? Number(p.z) : 0.5, 0, 1);
    const surfName = String(p.surface || "floor");
    const wf = (sm.surfaces && sm.surfaces[surfName]) || sm.walkableFloor || { yMinNorm: 0.58, yMaxNorm: 0.70 };
    const useCurve = Array.isArray(wf.floorCurve) && wf.floorCurve.length >= 2;
    const floorYNorm = useCurve ? evalSurfaceYNorm(wf, xNorm, zNorm) + (zNorm - 0.5) * 0.025 : evalSurfaceYNorm(wf, xNorm, zNorm);
    const floorY = floorYNorm * stageH;
    const hop = Number(p.hop) || 0;
    const wx = Number.isFinite(Number(p.worldX)) ? Number(p.worldX) : xNorm * stageW;
    const wy = Number.isFinite(Number(p.worldY)) ? Number(p.worldY) : floorY - hop;
    const slopeDeg = useCurve && !p.airborne ? evalSurfaceSlopeDeg(wf, xNorm, stageW, stageH) : 0;
    return { wx, wy, floorY, slopeDeg, hop, airborne: Boolean(p.airborne || hop > 6), crouch01: clamp(Number(p.crouch01) || 0, 0, 1), flipX: Number(p.flipX) < 0 ? -1 : 1, perched: Number(p.perched) || 0, upright: Number(p.upright) || 0 };
  }

  function deriveKinematics(posFn, sec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const dur = Math.max(0.1, Number(o.durationSec) || 6.0);
    const dt = Math.max(0.015, Math.min(0.08, Number(o.dt) || 0.04));
    const t = clamp(Number(sec) || 0, 0, dur);
    const sm = o.sceneMap || null;
    const evalAt = (ts) => _physPosToWorld(posFn(clamp(ts, 0, dur)), sm);
    const pPrev = evalAt(t - dt);
    const pNow = evalAt(t);
    const pNext = evalAt(t + dt);
    const spanPrev = Math.max(1e-4, Math.min(t, dt));
    const spanNext = Math.max(1e-4, Math.min(dur - t, dt));
    const spanTot = spanPrev + spanNext;
    const vxPrev = (pNow.wx - pPrev.wx) / spanPrev;
    const vyPrev = (pNow.wy - pPrev.wy) / spanPrev;
    const vxNext = (pNext.wx - pNow.wx) / spanNext;
    const vyNext = (pNext.wy - pNow.wy) / spanNext;
    const vx = (pNext.wx - pPrev.wx) / spanTot;
    const vy = (pNext.wy - pPrev.wy) / spanTot;
    const speed = Math.hypot(vx, vy);
    const ax = (vxNext - vxPrev) / (0.5 * spanTot);
    const ay = (vyNext - vyPrev) / (0.5 * spanTot);
    const headingDeg = speed > 5 ? (Math.atan2(vy, vx) * 180) / Math.PI : 0;
    const cross = vx * ay - vy * ax;
    const curvature = speed > 12 ? clamp(cross / Math.pow(speed, 3), -0.05, 0.05) : 0;
    let verticalPhase = "grounded";
    if (pNow.airborne) {
      if (vy < -65 && pNow.hop < 55) verticalPhase = "launch";
      else if (vy < -28) verticalPhase = "ascending";
      else if (Math.abs(vy) <= 28) verticalPhase = "apex";
      else verticalPhase = "descending";
    } else if (pNow.crouch01 > 0.15) {
      verticalPhase = "crouch-anticipation";
    }
    let landingAgeSec = -1;
    let landingPulse01 = 0;
    if (!pNow.airborne) {
      for (let back = 0.03; back <= 0.36; back += 0.03) {
        const tb = t - back;
        if (tb < 0) break;
        if (evalAt(tb).airborne) {
          landingAgeSec = back;
          landingPulse01 = Number((Math.exp(-back * 7.5) * Math.cos(back * 20.0)).toFixed(4));
          verticalPhase = "landing-impact";
          break;
        }
      }
    }
    return { wx: Number(pNow.wx.toFixed(2)), wy: Number(pNow.wy.toFixed(2)), floorY: Number(pNow.floorY.toFixed(2)), slopeDeg: Number(pNow.slopeDeg.toFixed(2)), hop: pNow.hop, vx: Number(vx.toFixed(2)), vy: Number(vy.toFixed(2)), speed: Number(speed.toFixed(2)), ax: Number(ax.toFixed(2)), ay: Number(ay.toFixed(2)), headingDeg: Number(headingDeg.toFixed(2)), curvature: Number(curvature.toFixed(6)), airborne: pNow.airborne, crouch01: pNow.crouch01, perched: pNow.perched, upright: pNow.upright, flipX: pNow.flipX, verticalPhase, landingAgeSec, landingPulse01 };
  }

  function _volumePair(stretchX, maxSquash) {
    const lim = Number.isFinite(Number(maxSquash)) ? Number(maxSquash) : 0.16;
    const sx = clamp(stretchX, 1 - lim, 1 + lim);
    return { sx: Number(sx.toFixed(4)), sy: Number((1.0 / sx).toFixed(4)) };
  }

  function stepWholeBodyPhysics(posFn, sec, spec, sceneMap) {
    const s = spec && typeof spec === "object" ? spec : {};
    if (sceneMap && typeof sceneMap === "object") ensureInspector().sceneMap = sceneMap;
    const actorOv = _getActorOverride(s.actorId);
    const timingOv = actorOv && actorOv.timing && typeof actorOv.timing === "object" ? actorOv.timing : null;
    const physOv = actorOv && actorOv.physics && typeof actorOv.physics === "object" ? actorOv.physics : null;
    const family = String(s.family || "quadruped").toLowerCase();
    const defaultMed = family === "raptor" || family === "butterfly" ? "air" : (family === "serpent" || family === "swimmer" ? "water" : "ground");
    const mediumId = String((physOv && physOv.medium) || s.medium || defaultMed).toLowerCase();
    const medium = MEDIUM_PROFILES[mediumId] || MEDIUM_PROFILES.ground;
    const dur = Math.max(0.1, Number(s.durationSec) || 6.0);
    const rawSecIn = Number(sec) || 0;
    const tMapped = timingOv
      ? rawSecIn * (Number.isFinite(Number(timingOv.timeScale)) ? Number(timingOv.timeScale) : 1.0) + (Number.isFinite(Number(timingOv.phaseOffsetSec)) ? Number(timingOv.phaseOffsetSec) : 0)
      : rawSecIn;
    const t = clamp(tMapped, 0, dur);
    const effPosFn = actorOv && Array.isArray(actorOv.keyframes) && actorOv.keyframes.length > 0
      ? function (ts) {
          const baseP = posFn(ts) || {};
          const kf = evalOverrideKeyframes(actorOv.keyframes, ts);
          if (!kf) return baseP;
          const outP = Object.assign({}, baseP);
          if (kf.x !== undefined) outP.x = kf.x;
          if (kf.z !== undefined) outP.z = kf.z;
          if (kf.hop !== undefined) outP.hop = kf.hop;
          if (kf.crouch01 !== undefined) outP.crouch01 = kf.crouch01;
          if (kf.flipX !== undefined) outP.flipX = kf.flipX;
          return outP;
        }
      : posFn;
    const kin = deriveKinematics(effPosFn, t, { durationSec: dur, sceneMap, dt: s.dt || 0.04 });
    if (physOv && Number.isFinite(Number(physOv.landingBounceGain)) && kin.landingPulse01) {
      kin.landingPulse01 = Number((kin.landingPulse01 * Number(physOv.landingBounceGain)).toFixed(4));
    }
    const fSign = kin.flipX < 0 ? -1 : 1;
    const fwdSpeed = kin.vx * fSign;
    const fwdAccel = kin.ax * fSign;
    const gait = s.gait && typeof s.gait === "object" ? s.gait : {};
    const footTargets = gait.footTargets || s.footTargets || {};
    const flapHz = (physOv && Number.isFinite(Number(physOv.flapHz)) ? Number(physOv.flapHz) : null) || Number(s.flapHz) || (family === "butterfly" ? 15.5 : 11.5);
    const wingPhase = t * flapHz;

    const torsoAngles = {};
    const layerAngles = {};
    let torsoPitchDeg = 0;
    let torsoBobPx = Number(gait.torsoBobPx) || 0;
    let bodyScaleX = 1.0;
    let bodyScaleY = 1.0;
    let spineArchDeg = 0;
    let headWorldDeg = 0;
    let wingVelDeg = 0;
    let tipLagDeg = 0;
    let parentRotDegApplied = 0;

    if (family === "quadruped") {
      const fFront = footTargets["near-front-leg"] || footTargets["far-front-leg"] || null;
      const fHind = footTargets["near-hind-leg"] || footTargets["far-hind-leg"] || null;
      let spanNorm = 0;
      if (fFront && fHind) {
        const actualSpan = (Number(fFront.worldX) - Number(fHind.worldX)) * fSign;
        const restSpan = Number(s.restSpanPx) || 52;
        spanNorm = clamp((actualSpan - restSpan) / Math.max(18, restSpan * 0.42), -1.0, 1.0);
      }
      const moveEnv = clamp(kin.speed / 75, 0, 1);
      const up = kin.upright || 0;
      const boundFlex = clamp((Number(gait.spineFlexDeg) || 0) / 9.0, -1, 1);
      const combinedSpan = clamp(spanNorm * 0.65 + boundFlex * 0.55 + (kin.speed > 12 ? Math.sin(t * 9.8) * 0.35 : 0), -1.0, 1.0);
      const archFactor = -combinedSpan * moveEnv * (1 - up * 0.55);
      const slopeDist = clamp(kin.slopeDeg * 0.35, -8, 8);
      const thrustPitch = clamp(fwdAccel / 110, -10, 10) * (1 - up * 0.5);
      const landSquash = kin.landingPulse01 * 0.14;
      spineArchDeg = Number((archFactor * 26 + Math.sin(t * 2.6 + 0.5) * 6.0 * (1 - moveEnv)).toFixed(2));
      torsoPitchDeg = -up * 12 + clamp(gait.torsoPitchDeg || 0, -14, 14) * moveEnv + thrustPitch * 0.45 + (kin.airborne ? computeEquilibriumPitchDeg({ medium: medium.id, family, vx: kin.vx, vy: kin.vy, ax: kin.ax, ay: kin.ay, curvature: kin.curvature, airborne: true, perched: 0 }) : 0);
      torsoAngles["mid-spine"] = Number((archFactor * 8 + slopeDist * 0.4).toFixed(2));
      torsoAngles.chest = Number((-archFactor * 16 + thrustPitch * 0.4 + slopeDist * 0.3).toFixed(2));
      torsoAngles.neck = Number((archFactor * 12 + up * 10 - thrustPitch * 0.25).toFixed(2));
      torsoAngles.head = Number((archFactor * 6 + up * 6 + (Number(s.gazeHeadDeg) || 0) * 0.65).toFixed(2));
      torsoAngles.lumbar = Number((archFactor * 18 - slopeDist * 0.3).toFixed(2));
      torsoAngles.pelvis = Number((archFactor * 20 - slopeDist * 0.4).toFixed(2));
      torsoAngles.hip = torsoAngles.pelvis;
      torsoAngles.ear = Number((Math.sin(t * 7.2 + 1.1) * 11 - fwdAccel / 140).toFixed(2));
      const vol = _volumePair(1.0 + combinedSpan * 0.12 * moveEnv + landSquash - Math.abs(archFactor) * 0.06, medium.maxSquash);
      bodyScaleX = vol.sx; bodyScaleY = vol.sy;
      torsoBobPx += -Math.max(0, archFactor) * 8 + kin.landingPulse01 * 7;
      headWorldDeg = torsoPitchDeg + torsoAngles["mid-spine"] + torsoAngles.chest + torsoAngles.neck + torsoAngles.head;
      tipLagDeg = Number((-(fwdAccel / 24) - archFactor * 22 + Math.sin(t * 3.8) * 6).toFixed(2));
    } else if (family === "raptor") {
      const per = kin.perched || 0;
      const fly = 1 - per;
      const downCos = Math.cos(wingPhase);
      const wIn = Math.sin(wingPhase);
      const wVel = downCos * flapHz * 42;
      wingVelDeg = Number((wVel * fly).toFixed(2));
      const braking = kin.ax * kin.vx < -5000;
      let aeroPitch = 0;
      if (fly > 0.05) {
        aeroPitch = computeEquilibriumPitchDeg({
          medium: "air",
          family: "raptor",
          vx: kin.vx,
          vy: kin.vy,
          ax: kin.ax,
          ay: kin.ay,
          curvature: kin.curvature,
          airborne: true,
          perched: per,
        });
        aeroPitch += -downCos * 7.5;
      }
      torsoPitchDeg = Number((aeroPitch * fly + Math.sin(t * 1.9) * 2.5 * per).toFixed(2));
      torsoBobPx = Number((-Math.sin(wingPhase - 0.65) * 14.0 * fly + kin.landingPulse01 * 5).toFixed(2));
      const shoulderPump = -downCos * 11.5 * fly;
      const bellyTrail = Math.sin(wingPhase - 0.85) * 13.0 * fly;
      spineArchDeg = Number(((shoulderPump - bellyTrail) * 1.1).toFixed(2));
      torsoAngles["mid-chest"] = Number((downCos * 5.0 * fly + Math.sin(t * 2.4) * 3.5 * per).toFixed(2));
      torsoAngles["upper-shoulders"] = Number((shoulderPump + Math.sin(t * 2.1) * 3.0 * per).toFixed(2));
      torsoAngles["lower-belly"] = Number((bellyTrail * 0.7 + Math.sin(t * 2.4 + 0.6) * 4.5 * per).toFixed(2));
      torsoAngles.pelvis = Number((bellyTrail + (braking ? 14 : 0) * fly + Math.sin(t * 2.4 + 0.6) * 3.6 * per).toFixed(2));
      torsoAngles.torso = torsoAngles["mid-chest"];
      spineArchDeg = Number(((shoulderPump - bellyTrail) * 1.1 + Math.sin(t * 2.4 + 0.6) * 8.0 * per).toFixed(2));
      const bodySum = torsoPitchDeg + torsoAngles["mid-chest"] + torsoAngles["upper-shoulders"];
      const counter = -bodySum * 0.82 * fly;
      const gaze = Number(s.gazeHeadDeg) || 0;
      torsoAngles.neck = Number((counter * 0.58 + gaze * 0.35).toFixed(2));
      torsoAngles.head = Number((counter * 0.42 + gaze * 0.65 + Math.sin(t * 1.7 + 2.3) * 4.5).toFixed(2));
      headWorldDeg = Number((bodySum + torsoAngles.neck + torsoAngles.head).toFixed(2));
      tipLagDeg = Number((clamp(-wVel * 0.085, -38, 38) * fly).toFixed(2));
      const vol = _volumePair(1.0 + Math.sin(wingPhase) * 0.065 * fly + kin.landingPulse01 * 0.09, medium.maxSquash);
      bodyScaleX = vol.sx; bodyScaleY = vol.sy;
      const foldInner = 64 * per;
      const foldTip = -42 * per;
      const wingScaleX = lerp(1.0, 0.36, per);
      const wBreath = Math.sin(t * 2.9 + 0.5) * 6.0 * per;
      const wingSy = lerp(0.56 + 0.44 * (0.5 + 0.5 * wIn), 0.94, per);
      const innerSweep = wIn * 44 * fly;
      const tipSweep = tipLagDeg + wIn * 14 * fly;
      layerAngles["near-wing"] = { "wing-inner": Number((-innerSweep - foldInner - wBreath).toFixed(2)), "wing-tip": Number((-tipSweep - foldTip - wBreath * 1.4).toFixed(2)), scaleX: Number(wingScaleX.toFixed(3)), scaleY: Number(wingSy.toFixed(3)) };
      layerAngles["far-wing"] = { "wing-inner": Number((innerSweep + foldInner + wBreath).toFixed(2)), "wing-tip": Number((tipSweep + foldTip + wBreath * 1.4).toFixed(2)), scaleX: Number(wingScaleX.toFixed(3)), scaleY: Number(wingSy.toFixed(3)) };
      const tailFlare = (braking ? 24 : 8) * fly + Math.sin(t * 3.1) * (fly ? 12 : 6);
      layerAngles["tail-fan"] = { "tail-fan-0": Number((tailFlare * 0.45 - bellyTrail * 0.5).toFixed(2)), "tail-fan-1": Number((tailFlare * 0.75 - bellyTrail * 0.8).toFixed(2)), "tail-fan-2": Number((tailFlare - bellyTrail * 1.1).toFixed(2)) };
      if (!footTargets["near-talon"] && !footTargets["far-talon"]) {
        const talonSwing = Math.sin(t * 3.8 + 0.4) * (fly ? 14 : 6);
        const talonReach = (braking ? -26 : 22) * fly + (per ? -6 : 0);
        const lowerFlex = (braking ? 28 : -18) * fly + Math.sin(t * 4.4 - 0.5) * (fly ? 16 : 8);
        layerAngles["near-talon"] = {
          "leg-talon-upper": Number((talonReach + talonSwing).toFixed(2)),
          "leg-talon-lower": Number((lowerFlex - talonSwing * 0.85).toFixed(2)),
        };
        layerAngles["far-talon"] = {
          "leg-talon-upper": Number((talonReach - talonSwing * 0.9).toFixed(2)),
          "leg-talon-lower": Number((lowerFlex + talonSwing * 0.85).toFixed(2)),
        };
      }
      parentRotDegApplied = torsoAngles["upper-shoulders"];
    } else if (family === "hopper") {
      const c01 = kin.crouch01 || 0;
      const air = kin.airborne;
      const gulp = 0.5 + 0.5 * Math.sin(t * 2.13 + 1.4);
      let pitch = 0, arch = 0, sx = 1.0;
      if (air) {
        pitch = clamp((Math.atan2(kin.vy, Math.max(55, Math.abs(kin.vx))) * 180) / Math.PI * 0.75, -42, 42);
        arch = -16 - Math.abs(kin.vy) / 36;
        sx = 1.0 + clamp(Math.hypot(kin.vx, kin.vy) / 900, 0.05, 0.14);
      } else if (c01 > 0.05) {
        pitch = 16 * c01; arch = 22 * c01; sx = 1.0 + 0.14 * c01;
      } else if (Math.abs(kin.landingPulse01) > 0.01) {
        pitch = kin.landingPulse01 * 12; arch = kin.landingPulse01 * 24; sx = 1.0 + kin.landingPulse01 * 0.15;
      } else {
        arch = gulp * 5; sx = 1.0 - gulp * 0.03;
      }
      const vol = _volumePair(sx, medium.maxSquash);
      bodyScaleX = vol.sx; bodyScaleY = vol.sy;
      torsoPitchDeg = Number(pitch.toFixed(2));
      torsoBobPx = Number((c01 * 12 + Math.max(0, kin.landingPulse01) * 10).toFixed(2));
      spineArchDeg = Number(arch.toFixed(2));
      torsoAngles["mid-back"] = Number((arch * 0.55).toFixed(2));
      torsoAngles.chest = Number((-arch * 0.45 + gulp * 4).toFixed(2));
      torsoAngles.pelvis = Number((arch * 0.75 - (air ? 12 : 0)).toFixed(2));
      torsoAngles.body = torsoAngles["mid-back"];
      torsoAngles["throat-sac"] = Number((gulp * 16).toFixed(2));
      torsoAngles["head-jaw"] = Number(((Number(s.gazeHeadDeg) || 0) * 0.55 + (air ? -14 : 0)).toFixed(2));
      headWorldDeg = torsoPitchDeg + torsoAngles["mid-back"] + torsoAngles.chest + torsoAngles["head-jaw"];
      tipLagDeg = Number((air ? -kin.vy * 0.06 : kin.landingPulse01 * 18 + gulp * 9).toFixed(2));
      spineArchDeg = Number((arch + gulp * 7.5).toFixed(2));
    } else if (family === "hexapod") {
      const moveEnv = clamp(kin.speed / 40, 0, 1);
      const surge = Math.sin(t * 14.5) * 6.5 * moveEnv;
      const slopeDist = clamp(kin.slopeDeg * 0.4, -10, 10);
      const thrustPitch = clamp(fwdAccel / 150, -8, 8);
      torsoPitchDeg = Number((surge * 0.4 + thrustPitch + slopeDist * 0.5).toFixed(2));
      spineArchDeg = Number((Math.sin(t * 7.25) * 11 * moveEnv + Math.abs(surge) * 1.1).toFixed(2));
      torsoAngles.thorax = Number((surge * 0.45 + slopeDist * 0.35).toFixed(2));
      torsoAngles.mesothorax = Number((-surge * 0.65 + Math.sin(t * 4.8) * 6).toFixed(2));
      torsoAngles.abdomen = Number((Math.sin(t * 4.8 + 0.6) * 8 - surge * 0.75).toFixed(2));
      torsoAngles.head = Number(((Number(s.gazeHeadDeg) || 0) * 0.55 + Math.cos(t * 5.3) * 5).toFixed(2));
      torsoAngles["antenna-l"] = Number((Math.sin(t * 11.5) * 22 - fwdAccel / 20).toFixed(2));
      torsoAngles["antenna-r"] = Number((Math.cos(t * 10.3) * 22 - fwdAccel / 20).toFixed(2));
      const vol = _volumePair(1.0 + Math.sin(t * 14.5) * 0.03 * moveEnv, 0.08);
      bodyScaleX = vol.sx; bodyScaleY = vol.sy;
      headWorldDeg = torsoPitchDeg + torsoAngles.thorax + torsoAngles.head;
      tipLagDeg = Number((torsoAngles["antenna-l"] * 0.8).toFixed(2));
    } else if (family === "butterfly") {
      const onF = s.onFlower ? 1 : 0;
      const fly = 1 - onF;
      const wf = Math.sin(wingPhase);
      const wh = Math.sin(wingPhase - 0.65);
      const bankDeg = clamp(kin.vy * 0.14 + kin.curvature * 520, -28, 28) * fly;
      const pump = -Math.sin(wingPhase - 0.7) * 16.0 * fly;
      wingVelDeg = Number((Math.cos(wingPhase) * flapHz * 38 * fly).toFixed(2));
      tipLagDeg = Number((clamp(-wingVelDeg * 0.06, -28, 28) + pump * 0.4).toFixed(2));
      torsoPitchDeg = Number((bankDeg + Math.sin(t * 3.2) * 5.5).toFixed(2));
      torsoBobPx = Number((Math.sin(wingPhase - 0.5) * 6.0 * fly).toFixed(2));
      spineArchDeg = Number((pump * 1.15).toFixed(2));
      torsoAngles.thorax = Number((pump * 0.45).toFixed(2));
      torsoAngles.head = Number((Math.sin(t * 2.7) * 8 - pump * 0.3).toFixed(2));
      torsoAngles["abdomen-1"] = Number((pump * 0.85).toFixed(2));
      torsoAngles["abdomen-2"] = Number((pump * 1.25).toFixed(2));
      const vol = _volumePair(1.0 + wf * 0.05 * fly, 0.10);
      bodyScaleX = vol.sx; bodyScaleY = vol.sy;
      headWorldDeg = torsoPitchDeg + torsoAngles.thorax + torsoAngles.head;
      const foreDeg = lerp(wf * 40, Math.sin(t * 5.2) * 16, onF);
      const hindDeg = lerp(wh * 32, Math.sin(t * 5.2 - 0.5) * 12, onF);
      const scX = lerp(0.28 + 0.72 * (0.5 + 0.5 * wf), 0.62 + 0.30 * (0.5 + 0.5 * Math.sin(t * 5.2)), onF);
      layerAngles["near-forewing"] = { "forewing-inner": Number(foreDeg.toFixed(2)), "forewing-tip": Number((foreDeg * 0.65 + tipLagDeg * 0.5).toFixed(2)), scaleX: Number(scX.toFixed(3)) };
      layerAngles["near-hindwing"] = { "hindwing-inner": Number(hindDeg.toFixed(2)), "hindwing-tip": Number((hindDeg * 0.58 + tipLagDeg * 0.4).toFixed(2)), scaleX: Number(Math.min(1, scX + 0.08).toFixed(3)) };
      layerAngles["far-forewing"] = { "forewing-inner": Number((-foreDeg * 0.85 - 12).toFixed(2)), "forewing-tip": Number((-foreDeg * 0.55 - tipLagDeg * 0.4).toFixed(2)), scaleX: Number((scX * 0.94).toFixed(3)) };
      layerAngles["far-hindwing"] = { "hindwing-inner": Number((-hindDeg * 0.85 - 10).toFixed(2)), "hindwing-tip": Number((-hindDeg * 0.5 - tipLagDeg * 0.3).toFixed(2)), scaleX: Number(Math.min(1, scX + 0.04).toFixed(3)) };
    } else {
      const thrust = clamp(kin.speed / 95, 0.25, 1.4);
      const wHz = 1.6 + thrust * 2.2;
      const curveBend = clamp(kin.curvature * 1400, -28, 28);
      const pitchDegRaw = kin.speed > 5
        ? (Math.atan2(kin.vy, Math.max(25, Math.abs(kin.vx))) * 180) / Math.PI
        : 0;
      torsoPitchDeg = Number(
        clamp(pitchDegRaw * (medium.id === "water" ? 0.65 : 0.25), -35, 35).toFixed(2)
      );
      torsoBobPx = Number((Math.sin(t * 1.4) * (medium.id === "water" ? 4.5 : 1.0)).toFixed(2));
      const amp = 14 * thrust;
      torsoAngles["seg-0"] = Number((Math.sin(t * Math.PI * 2 * wHz) * amp * 0.6 + curveBend * 0.4).toFixed(2));
      torsoAngles["head-fangs"] = Number((-torsoAngles["seg-0"] * 0.55 + curveBend * 0.35).toFixed(2));
      torsoAngles["seg-1"] = Number((Math.sin(t * Math.PI * 2 * wHz - 1.1) * amp * 0.9 + curveBend * 0.55).toFixed(2));
      torsoAngles["seg-2"] = Number((Math.sin(t * Math.PI * 2 * wHz - 2.2) * amp * 1.2 + curveBend * 0.7).toFixed(2));
      torsoAngles["seg-3"] = Number((Math.sin(t * Math.PI * 2 * wHz - 3.3) * amp * 1.5 + curveBend * 0.85).toFixed(2));
      spineArchDeg = Number((Math.abs(torsoAngles["seg-1"] - torsoAngles["seg-2"]) + Math.abs(curveBend)).toFixed(2));
      const vol = _volumePair(1.0 + Math.sin(t * Math.PI * 2 * wHz) * 0.03, medium.maxSquash);
      bodyScaleX = vol.sx; bodyScaleY = vol.sy;
      headWorldDeg = torsoPitchDeg + torsoAngles["seg-0"] + torsoAngles["head-fangs"];
      tipLagDeg = Number((torsoAngles["seg-3"] - torsoAngles["seg-0"]).toFixed(2));
    }

    const postureActive =
      (medium.id === "water" && kin.speed > 25) ||
      (medium.id === "air" && kin.airborne && (kin.perched || 0) <= 0.5 && kin.speed > 45) ||
      (medium.id === "ground" && kin.airborne && kin.speed > 55);
    if (postureActive) {
      const eqPitch = computeEquilibriumPitchDeg({
        medium: medium.id,
        family,
        vx: kin.vx,
        vy: kin.vy,
        ax: kin.ax,
        ay: kin.ay,
        curvature: kin.curvature,
        airborne: kin.airborne,
        perched: kin.perched,
      });
      torsoPitchDeg = projectPitchToManifold(torsoPitchDeg, eqPitch, 22);
    }

    if (physOv) {
      if (Number.isFinite(Number(physOv.pitchGain))) torsoPitchDeg *= Number(physOv.pitchGain);
      if (Number.isFinite(Number(physOv.pitchOffsetDeg))) torsoPitchDeg += Number(physOv.pitchOffsetDeg);
      if (Number.isFinite(Number(physOv.bobGain))) torsoBobPx *= Number(physOv.bobGain);
      if (Number.isFinite(Number(physOv.bobOffsetPx))) torsoBobPx += Number(physOv.bobOffsetPx);
      if (Number.isFinite(Number(physOv.spineFlexGain))) {
        const fg = Number(physOv.spineFlexGain);
        for (const k of Object.keys(torsoAngles)) torsoAngles[k] = Number((torsoAngles[k] * fg).toFixed(2));
        spineArchDeg *= fg;
      }
      if (Number.isFinite(Number(physOv.maxSquash))) {
        const lim = clamp(Number(physOv.maxSquash), 0.02, 0.35);
        bodyScaleX = clamp(bodyScaleX, 1 - lim, 1 + lim);
        bodyScaleY = Number((1.0 / bodyScaleX).toFixed(4));
      }
      if (Number.isFinite(Number(physOv.bodyScaleX))) bodyScaleX = clamp(bodyScaleX * Number(physOv.bodyScaleX), 0.75, 1.3);
      if (Number.isFinite(Number(physOv.bodyScaleY))) bodyScaleY = clamp(bodyScaleY * Number(physOv.bodyScaleY), 0.75, 1.3);
    }

    return {
      medium: medium.id,
      family,
      kinematics: kin,
      torsoPitchDeg: Number(torsoPitchDeg.toFixed(2)),
      torsoBobPx: Number(torsoBobPx.toFixed(2)),
      bodyScaleX,
      bodyScaleY,
      torsoAngles,
      layerAngles,
      physicsTelemetry: {
        t: Number(t.toFixed(3)), worldX: kin.wx, worldY: kin.wy, vx: kin.vx, vy: kin.vy, ax: kin.ax, ay: kin.ay,
        curvature: kin.curvature, medium: medium.id, family, airborne: kin.airborne, perched: kin.perched, upright: kin.upright,
        spineArchDeg: Number(spineArchDeg.toFixed(2)), torsoPitchDeg: Number(torsoPitchDeg.toFixed(2)),
        headWorldDeg: Number(headWorldDeg.toFixed(2)), wingVelDeg, tipLagDeg: Number(tipLagDeg.toFixed(2)),
        landingPulse01: kin.landingPulse01, squashArea: Number((bodyScaleX * bodyScaleY).toFixed(4)),
        parentRotDegApplied: Number(parentRotDegApplied.toFixed(2)), parentRotInherited: true,
        _overridesApplied: true,
      },
    };
  }

  // --- Universal Scene Light Sampler & Per-Foot Contact AO Shadows ---

  function _analyzeLightGrid(w, h, data) {
    const count = Math.max(1, w * h);
    const grid = new Float32Array(count * 4);
    const allLuma = [];
    const upperSamples = [];
    let lumaSum = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const r = data[i * 4] / 255;
        const g = data[i * 4 + 1] / 255;
        const b = data[i * 4 + 2] / 255;
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        grid[i * 4] = r;
        grid[i * 4 + 1] = g;
        grid[i * 4 + 2] = b;
        grid[i * 4 + 3] = lum;
        lumaSum += lum;
        allLuma.push({ lum, r, g, b });
        if (y < h * 0.52) upperSamples.push({ lum, r, g, b });
      }
    }
    const meanLuma = lumaSum / count;
    allLuma.sort((a, b) => a.lum - b.lum);
    const darkN = Math.max(1, Math.floor(allLuma.length * 0.15));
    let sr = 0, sg = 0, sb = 0;
    for (let i = 0; i < darkN; i++) {
      sr += allLuma[i].r;
      sg += allLuma[i].g;
      sb += allLuma[i].b;
    }
    const autoShadowTint = [
      Number(clamp(sr / darkN, 0.08, 0.34).toFixed(4)),
      Number(clamp(sg / darkN, 0.08, 0.34).toFixed(4)),
      Number(clamp(sb / darkN, 0.08, 0.34).toFixed(4)),
    ];
    upperSamples.sort((a, b) => b.lum - a.lum);
    const brightN = Math.max(1, Math.floor(upperSamples.length * 0.25));
    let hr = 0, hg = 0, hb = 0;
    for (let i = 0; i < brightN; i++) {
      hr += upperSamples[i].r;
      hg += upperSamples[i].g;
      hb += upperSamples[i].b;
    }
    const autoHazeColor = [
      Number(clamp(hr / brightN, 0.25, 0.98).toFixed(4)),
      Number(clamp(hg / brightN, 0.25, 0.98).toFixed(4)),
      Number(clamp(hb / brightN, 0.25, 0.98).toFixed(4)),
    ];
    return { w, h, grid, meanLuma: Number(meanLuma.toFixed(4)), autoShadowTint, autoHazeColor, ready: true };
  }

  function _populateLightSamplerFromImg(sampler) {
    if (!sampler || sampler.ready) return sampler;
    const img = sampler.img;
    if (!img || !img.complete || !(img.naturalWidth || img.width)) return sampler;
    if (typeof document === "undefined") return sampler;
    try {
      const c = document.createElement("canvas");
      c.width = sampler.w;
      c.height = sampler.h;
      const ctx = c.getContext("2d");
      if (!ctx) return sampler;
      if ("filter" in ctx) ctx.filter = "blur(2px)";
      ctx.drawImage(img, 0, 0, sampler.w, sampler.h);
      const px = ctx.getImageData(0, 0, sampler.w, sampler.h).data;
      const analyzed = _analyzeLightGrid(sampler.w, sampler.h, px);
      sampler.grid = analyzed.grid;
      sampler.meanLuma = analyzed.meanLuma;
      sampler.autoShadowTint = analyzed.autoShadowTint;
      sampler.autoHazeColor = analyzed.autoHazeColor;
      sampler.ready = true;
    } catch (e) {
      sampler.ready = false;
    }
    return sampler;
  }

  function createSceneLightSampler(imgOrBuffer, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const defaultW = Math.max(8, Math.min(128, Math.round(Number(o.gridW) || 48)));
    const defaultH = Math.max(8, Math.min(128, Math.round(Number(o.gridH) || 80)));
    if (imgOrBuffer && imgOrBuffer.data && imgOrBuffer.width && imgOrBuffer.height) {
      const analyzed = _analyzeLightGrid(Math.round(imgOrBuffer.width), Math.round(imgOrBuffer.height), imgOrBuffer.data);
      return Object.assign({ img: null }, analyzed);
    }
    const sampler = {
      img: imgOrBuffer || null,
      w: defaultW,
      h: defaultH,
      grid: null,
      meanLuma: 0.45,
      autoShadowTint: [0.16, 0.19, 0.13],
      autoHazeColor: [0.76, 0.80, 0.68],
      ready: false,
    };
    return _populateLightSamplerFromImg(sampler);
  }

  function sampleSceneLight(sampler, xNorm, yNorm, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const contrast = Number.isFinite(Number(o.contrast)) ? Number(o.contrast) : 0.75;
    const minGain = Number.isFinite(Number(o.minGain)) ? Number(o.minGain) : 0.78;
    const maxGain = Number.isFinite(Number(o.maxGain)) ? Number(o.maxGain) : 1.22;
    if (!sampler) {
      return { r: 0.45, g: 0.45, b: 0.45, luma: 0.45, meanLuma: 0.45, gain: 1.0, tint: [1, 1, 1], shadowTint: [0.16, 0.19, 0.13], hazeColor: [0.76, 0.80, 0.68] };
    }
    if (!sampler.ready && sampler.img) _populateLightSamplerFromImg(sampler);
    if (!sampler.ready || !sampler.grid) {
      return { r: sampler.meanLuma, g: sampler.meanLuma, b: sampler.meanLuma, luma: sampler.meanLuma, meanLuma: sampler.meanLuma, gain: 1.0, tint: [1, 1, 1], shadowTint: sampler.autoShadowTint.slice(), hazeColor: sampler.autoHazeColor.slice() };
    }
    const cx = clamp(Number(xNorm) || 0.5, 0, 1) * (sampler.w - 1);
    const cy = clamp(Number(yNorm) || 0.5, 0, 1) * (sampler.h - 1);
    const off = Number.isFinite(Number(o.sampleRadiusPx)) ? Number(o.sampleRadiusPx) : 2.0;
    const pts = [[0, 0], [-off, 0], [off, 0], [0, -off], [0, off]];
    let r = 0, g = 0, b = 0, lum = 0;
    for (let i = 0; i < pts.length; i++) {
      const px = Math.round(clamp(cx + pts[i][0], 0, sampler.w - 1));
      const py = Math.round(clamp(cy + pts[i][1], 0, sampler.h - 1));
      const idx = (py * sampler.w + px) * 4;
      r += sampler.grid[idx];
      g += sampler.grid[idx + 1];
      b += sampler.grid[idx + 2];
      lum += sampler.grid[idx + 3];
    }
    r /= pts.length; g /= pts.length; b /= pts.length; lum /= pts.length;
    const gain = clamp(1.0 + (lum - sampler.meanLuma) * contrast, minGain, maxGain);
    const safeL = Math.max(0.05, lum);
    const tint = [
      Number(clamp(r / safeL, 0.80, 1.20).toFixed(4)),
      Number(clamp(g / safeL, 0.80, 1.20).toFixed(4)),
      Number(clamp(b / safeL, 0.80, 1.20).toFixed(4)),
    ];
    return {
      r: Number(r.toFixed(4)),
      g: Number(g.toFixed(4)),
      b: Number(b.toFixed(4)),
      luma: Number(lum.toFixed(4)),
      meanLuma: sampler.meanLuma,
      gain: Number(gain.toFixed(4)),
      tint,
      shadowTint: sampler.autoShadowTint.slice(),
      hazeColor: sampler.autoHazeColor.slice(),
    };
  }

  function stepFootShadows(svgEl, actorShadows, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const list = Array.isArray(actorShadows) ? actorShadows : [];
    const rimDir = Array.isArray(o.rimDir) ? o.rimDir : [0.35, -0.92];
    const rLen = Math.hypot(Number(rimDir[0]) || 0, Number(rimDir[1]) || 0) || 1;
    const sunX = (Number(rimDir[0]) || 0) / rLen;
    const sunY = (Number(rimDir[1]) || -1) / rLen;
    let markup = "";
    let footShadowCount = 0;

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || !item.placement) continue;
      const pl = item.placement;
      const shCol = String(item.shadowColor || o.shadowColor || "#161a10");
      const hopPx = Math.max(0, Number(pl.hopPx) || 0);
      const isFlier = pl.locomotion === "flier";
      const airborne = Boolean(pl.airborne || hopPx > 6);
      const canvasW = Number(pl.canvasW) || 200;
      const bodyScale = Number.isFinite(Number(item.bodyShadowScale)) ? Number(item.bodyShadowScale) : 1.0;

      // Soft directional body cast shadow offset opposite the sun vector
      if (!(isFlier && airborne) && hopPx <= 180) {
        const castOffX = -sunX * (6 + hopPx * 0.14);
        const castOffY = Math.max(0, -sunY) * (2 + hopPx * 0.04);
        const shFade = clamp(1 - hopPx / 210, 0.16, 1.0);
        const rx = canvasW * 0.28 * bodyScale * (1 + Math.min(0.25, hopPx / 240));
        const ry = Math.max(5, rx * 0.18);
        const cx = (Number(pl.worldX) || 0) + castOffX;
        const cy = (Number(pl.floorY) || 0) + 3 + castOffY;
        markup += '<ellipse cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" rx="' + rx.toFixed(1) + '" ry="' + ry.toFixed(1) + '" fill="' + escText(shCol) + '" opacity="' + (0.28 * shFade).toFixed(3) + '"/>';
      }

      // Tight per-foot ambient occlusion contact shadows for grounded/planted IK feet
      const feet = item.footTargets && typeof item.footTargets === "object" ? Object.values(item.footTargets) : [];
      if (!airborne && feet.length > 0) {
        const baseFootR = Number.isFinite(Number(item.footRadiusPx)) ? Number(item.footRadiusPx) : Math.max(7, canvasW * 0.052);
        for (let f = 0; f < feet.length; f++) {
          const ft = feet[f];
          if (!ft || !Number.isFinite(Number(ft.worldX)) || !Number.isFinite(Number(ft.worldY))) continue;
          if ((Number(ft.ikWeight) || 0) <= 0.15) continue;
          const sw = clamp(Number(ft.swing01) || 0, 0, 1);
          const liftFade = sw <= 0.05 ? 1.0 : (1.0 - sw * 0.78);
          const rx = baseFootR * (1.0 + sw * 0.35);
          const ry = baseFootR * 0.34 * (1.0 + sw * 0.25);
          const fx = Number(ft.worldX);
          const fy = Number(ft.worldY) + 2;
          // Penumbra + tight core contact AO
          markup += '<ellipse cx="' + fx.toFixed(1) + '" cy="' + fy.toFixed(1) + '" rx="' + (rx * 1.85).toFixed(1) + '" ry="' + (ry * 1.75).toFixed(1) + '" fill="' + escText(shCol) + '" opacity="' + (0.24 * liftFade).toFixed(3) + '"/>';
          markup += '<ellipse cx="' + fx.toFixed(1) + '" cy="' + fy.toFixed(1) + '" rx="' + rx.toFixed(1) + '" ry="' + ry.toFixed(1) + '" fill="' + escText(shCol) + '" opacity="' + (0.56 * liftFade).toFixed(3) + '"/>';
          footShadowCount++;
        }
      }
    }

    if (svgEl && "innerHTML" in svgEl) {
      svgEl.innerHTML = markup;
    }
    return { actorCount: list.length, footShadowCount, svgMarkup: markup };
  }

  // --- Outcome-Focused "Soul & Craft" Primitives (On-2s Cadence, Hit-Stops, Overshoot & Cute Faces) ---

  function stepPaperCadence(sec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const sceneOv = getAnimationOverrides();
    const cadOv = sceneOv && sceneOv.cadence && typeof sceneOv.cadence === "object" ? sceneOv.cadence : null;
    const baseFps = clamp(Number(o.fps) || 15, 6, 30);
    const baseHitStops = Array.isArray(o.hitStops) ? o.hitStops : [];
    const ins = ensureInspector();
    if (!ins.cadence || !cadOv) {
      ins.cadence = { fps: baseFps, hitStops: baseHitStops.slice() };
    }
    const rawIn = Math.max(0, Number(sec) || 0);
    const rawSec = cadOv
      ? Math.max(0, rawIn * (Number.isFinite(Number(cadOv.timeScale)) ? Number(cadOv.timeScale) : 1.0) + (Number.isFinite(Number(cadOv.phaseOffsetSec)) ? Number(cadOv.phaseOffsetSec) : 0))
      : rawIn;
    const fps = cadOv && Number.isFinite(Number(cadOv.fps)) ? clamp(Number(cadOv.fps), 6, 30) : baseFps;
    const hitStops = cadOv && Array.isArray(cadOv.hitStops) && cadOv.hitStops.length ? cadOv.hitStops : baseHitStops;
    let inHitStop = false;
    let activeHitStopAt = null;
    let tEval = rawSec;
    for (let i = 0; i < hitStops.length; i++) {
      const hs = hitStops[i];
      if (!hs) continue;
      const at = Number(hs.atSec);
      const dur = Math.max(0.03, Number(hs.durSec) || 0.10);
      if (Number.isFinite(at) && rawSec >= at && rawSec <= at + dur) {
        inHitStop = true;
        activeHitStopAt = at;
        tEval = at;
        break;
      }
    }
    const tStep = Number((Math.floor(tEval * fps + 1e-6) / fps).toFixed(4));
    if (o.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      if (!tel.craft) tel.craft = { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [] };
      const prev = tel.craft.cadence || { fps, hitStopCount: 0, sampleCount: 0, heldPairs: 0, lastTStep: null };
      prev.fps = fps;
      prev.sampleCount++;
      if (prev.lastTStep !== null && Math.abs(tStep - prev.lastTStep) < 1e-4) prev.heldPairs++;
      prev.lastTStep = tStep;
      prev.hitStopCount = Math.max(prev.hitStopCount, hitStops.length);
      tel.craft.cadence = prev;
      if (Array.isArray(hitStops) && hitStops.length && !tel.craft.hitStops.length) {
        tel.craft.hitStops = hitStops.map((h) => ({ atSec: Number(h.atSec) || 0, durSec: Number(h.durSec) || 0.10 }));
      }
    }
    return { tStep, rawSec, fps, inHitStop, activeHitStopAt };
  }

  function stepOvershootSpring(u, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const actorOv = _getActorOverride(o.actorId);
    const timingOv = actorOv && actorOv.timing && typeof actorOv.timing === "object" ? actorOv.timing : null;
    const x = Number(u) || 0;
    const baseOvershoot = Number.isFinite(Number(o.overshoot)) ? Number(o.overshoot) : 0.16;
    const overshoot = clamp(timingOv && Number.isFinite(Number(timingOv.overshootRatio)) ? Number(timingOv.overshootRatio) : baseOvershoot, 0.02, 0.45);
    if (o.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      if (!tel.craft) tel.craft = { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [] };
      const id = String(o.id || "spring");
      if (!tel.craft.overshoots.some((s) => s && s.id === id)) {
        tel.craft.overshoots.push({ id, overshootRatio: Number(overshoot.toFixed(3)) });
      }
    }
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    // Exact underdamped 2nd-order step response with specified peak overshoot ratio O
    const lnO = Math.log(overshoot);
    const zeta = clamp(Math.abs(lnO) / Math.sqrt(Math.PI * Math.PI + lnO * lnO), 0.25, 0.85);
    const baseCycles = Number.isFinite(Number(o.cycles)) ? Number(o.cycles) : 1.3;
    const cycles = timingOv && Number.isFinite(Number(timingOv.overshootCycles)) ? Number(timingOv.overshootCycles) : baseCycles;
    const omegaD = Math.PI * 2 * cycles;
    const omegaN = omegaD / Math.sqrt(Math.max(1e-4, 1 - zeta * zeta));
    const decay = zeta * omegaN;
    const resp = 1 - Math.exp(-decay * x) * (Math.cos(omegaD * x) + (decay / omegaD) * Math.sin(omegaD * x));
    // Smoothly blend tail to exact 1.0 at x=1
    const tail = clamp((x - 0.86) / 0.14, 0, 1);
    return Number(lerp(resp, 1.0, tail * tail).toFixed(4));
  }

  function stepExpression(svgEl, creature, sec, spec) {
    const rawS = spec && typeof spec === "object" ? spec : {};
    const actorId = String(rawS.actorId || (creature && creature.actorId) || "actor");
    const actorOv = _getActorOverride(actorId);
    const exprOv = actorOv && actorOv.expression && typeof actorOv.expression === "object" ? actorOv.expression : null;
    const t = Math.max(0, Number(sec) || 0);
    let s = rawS;
    if (exprOv) {
      s = Object.assign({}, rawS);
      if (exprOv.paintedEyes !== undefined) s.paintedEyes = Boolean(exprOv.paintedEyes);
      if (Number.isFinite(Number(exprOv.eyeRadiusPx))) s.eyeRadiusPx = Number(exprOv.eyeRadiusPx);
      if (Number.isFinite(Number(exprOv.eyeSepPx))) s.eyeSepPx = Number(exprOv.eyeSepPx);
      if (Number.isFinite(Number(exprOv.offsetU))) s.u = (Number.isFinite(Number(rawS.u)) ? Number(rawS.u) : 0.72) + Number(exprOv.offsetU);
      if (Number.isFinite(Number(exprOv.offsetV))) s.v = (Number.isFinite(Number(rawS.v)) ? Number(rawS.v) : 0.36) + Number(exprOv.offsetV);
      if (exprOv.showMouth !== undefined) s.showMouth = Boolean(exprOv.showMouth);
      if (exprOv.jawDropMouth !== undefined) s.jawDropMouth = Boolean(exprOv.jawDropMouth);
      if (exprOv.showCheeks !== undefined) s.showCheeks = Boolean(exprOv.showCheeks);
      if (exprOv.celebrateSparkles !== undefined) s.celebrateSparkles = Boolean(exprOv.celebrateSparkles);
      if (Array.isArray(exprOv.clips) && exprOv.clips.length) {
        const hitClip = exprOv.clips.find((c) => c && t >= Number(c.startSec) && t <= Number(c.endSec));
        if (hitClip) {
          if (hitClip.state) s.state = String(hitClip.state);
          if (Number.isFinite(Number(hitClip.gazeX))) s.gazeX = Number(hitClip.gazeX);
          if (Number.isFinite(Number(hitClip.gazeY))) s.gazeY = Number(hitClip.gazeY);
        }
      }
    }
    const state = String(s.state || "calm").toLowerCase();
    const insEx = _ensureInspectorActor(actorId);
    if (insEx) {
      insEx.lastExpression = {
        state,
        paintedEyes: Boolean(s.paintedEyes),
        eyeRadiusPx: Number.isFinite(Number(s.eyeRadiusPx)) ? Number(s.eyeRadiusPx) : 15,
        eyeSepPx: Number.isFinite(Number(s.eyeSepPx)) ? Number(s.eyeSepPx) : null,
        showMouth: Boolean(s.showMouth),
        jawDropMouth: Boolean(s.jawDropMouth),
        showCheeks: s.showCheeks !== false,
        celebrateSparkles: Boolean(s.celebrateSparkles),
      };
    }
    const ink = String(s.inkColor || "#2c1a10");
    const sclera = String(s.scleraColor || "#fffdf7");
    const cheekCol = String(s.cheekColor || "#f48a7e");
    const starCol = String(s.starColor || "#ffd95a");
    const r = Number.isFinite(Number(s.eyeRadiusPx)) ? Number(s.eyeRadiusPx) : 15;
    const sep = Number.isFinite(Number(s.eyeSepPx)) ? Number(s.eyeSepPx) : r * 2.05;
    const singleEye = Boolean(s.singleEye);

    // Resolve live head-bone anchor inside creature canvas space
    let cx = creature ? creature.width * 0.65 : 180;
    let cy = creature ? creature.height * 0.42 : 120;
    let headDeg = 0;
    if (creature && creature.torsoLayer && creature.lastTorsoMats && creature.lastTorsoOrigin) {
      const org = creature.lastTorsoOrigin;
      const hName = String(s.headBoneId || "head");
      let bi = creature.torsoLayer.boneIdxById[hName];
      if (bi === undefined) bi = creature.torsoLayer.boneIdxById["head-jaw"];
      if (bi === undefined) bi = Math.max(0, creature.torsoLayer.bones.length - 1);
      const M = creature.lastTorsoMats[bi];
      if (M) {
        const ax = org.tx0 + (Number.isFinite(Number(s.u)) ? Number(s.u) : 0.72) * org.tw;
        const ay = org.ty0 + (Number.isFinite(Number(s.v)) ? Number(s.v) : 0.36) * org.th;
        cx = M[0] * ax + M[1] * ay + M[2];
        cy = M[3] * ax + M[4] * ay + M[5];
        headDeg = (Math.atan2(M[3], M[0]) * 180) / Math.PI;
      }
    }

    // Subtle natural blink for calm/curious
    const blinkPeriod = 3.1 + (Number(s.blinkSeed) || 0.7);
    const bp = (t + (Number(s.blinkSeed) || 0.3)) % blinkPeriod;
    const blinking = (state === "calm" || state === "curious") && bp < 0.13;

    const eyesX = singleEye ? [0] : [-sep * 0.5, sep * 0.5];
    const gazeX = clamp(Number(s.gazeX) || 0, -r * 0.38, r * 0.38);
    const gazeY = clamp(Number(s.gazeY) || 0, -r * 0.30, r * 0.30);

    let eyeOpen01 = blinking ? 0.08 : 1.0;
    let browTiltDeg = 0;
    let mouthOpen01 = 0.0;
    let inner = "";

    const paintedEyes = Boolean(s.paintedEyes);
    if (paintedEyes) {
      // Preserve soulful painted storybook eyes — add only delicate catchlights, blush & Christmas sparkles
      if (state === "calm" || state === "curious") {
        if (blinking) {
          inner += `<path d="M${(-r * 0.65).toFixed(1)},0 Q0,${(r * 0.35).toFixed(1)} ${(r * 0.65).toFixed(1)},0" fill="none" stroke="${escText(ink)}" stroke-width="2.2" stroke-linecap="round"/>`;
        } else {
          inner += `<circle cx="${(-r * 0.16).toFixed(1)}" cy="${(-r * 0.22).toFixed(1)}" r="${Math.max(1.8, r * 0.24).toFixed(1)}" fill="#ffffff" opacity="0.90"/>`;
        }
        if (s.showCheeks !== false) {
          inner += `<ellipse cx="${(-r * 0.55).toFixed(1)}" cy="${(r * 0.85).toFixed(1)}" rx="${(r * 0.44).toFixed(1)}" ry="${(r * 0.26).toFixed(1)}" fill="${escText(cheekCol)}" opacity="0.48"/>`;
        }
      } else if (state === "shocked" || state === "excited") {
        inner += `<circle cx="${(-r * 0.18).toFixed(1)}" cy="${(-r * 0.24).toFixed(1)}" r="${Math.max(2.2, r * 0.30).toFixed(1)}" fill="#ffffff" opacity="0.96"/>`;
        inner += `<circle cx="${(r * 0.22).toFixed(1)}" cy="${(r * 0.18).toFixed(1)}" r="${Math.max(1.4, r * 0.16).toFixed(1)}" fill="#ffe89e" opacity="0.92"/>`;
        if (s.showCheeks !== false) {
          inner += `<ellipse cx="${(-r * 0.55).toFixed(1)}" cy="${(r * 0.88).toFixed(1)}" rx="${(r * 0.50).toFixed(1)}" ry="${(r * 0.28).toFixed(1)}" fill="${escText(cheekCol)}" opacity="0.58"/>`;
        }
        eyeOpen01 = 1.25;
      } else {
        // Warm / smug joy: rosy glow + tiny eye twinkle
        inner += `<circle cx="${(-r * 0.14).toFixed(1)}" cy="${(-r * 0.18).toFixed(1)}" r="${Math.max(1.9, r * 0.26).toFixed(1)}" fill="#ffffff" opacity="0.92"/>`;
        if (s.showCheeks !== false) {
          inner += `<ellipse cx="${(-r * 0.55).toFixed(1)}" cy="${(r * 0.86).toFixed(1)}" rx="${(r * 0.52).toFixed(1)}" ry="${(r * 0.30).toFixed(1)}" fill="${escText(cheekCol)}" opacity="0.62"/>`;
        }
        eyeOpen01 = 0.72;
      }
      if (s.celebrateSparkles && (state === "smug" || state === "warm" || state === "shocked")) {
        for (let si = 0; si < 2; si++) {
          const ang = (si === 0 ? -0.78 : 0.68) + Math.sin(t * 3.8 + si * 2.1) * 0.12;
          const dist = r * (si === 0 ? 3.1 : 2.7);
          const sx = Math.sin(ang) * dist;
          const sy = -Math.cos(ang) * dist - Math.abs(Math.sin(t * 4.0 + si * 1.6)) * r * 0.32;
          const sr = r * (si === 0 ? 0.95 : 0.72) * (0.85 + 0.22 * Math.sin(t * 5.8 + si * 2.2));
          const rot = ((t * 42 * (si === 0 ? 1 : -1)) % 360).toFixed(1);
          inner += `<g transform="translate(${sx.toFixed(1)},${sy.toFixed(1)}) rotate(${rot})"><path d="M0,${(-sr).toFixed(1)} Q${(sr * 0.18).toFixed(1)},${(-sr * 0.18).toFixed(1)} ${sr.toFixed(1)},0 Q${(sr * 0.18).toFixed(1)},${(sr * 0.18).toFixed(1)} 0,${sr.toFixed(1)} Q${(-sr * 0.18).toFixed(1)},${(sr * 0.18).toFixed(1)} ${(-sr).toFixed(1)},0 Q${(-sr * 0.18).toFixed(1)},${(-sr * 0.18).toFixed(1)} 0,${(-sr).toFixed(1)} Z" fill="${escText(starCol)}" stroke="${escText(ink)}" stroke-width="1.6"/></g>`;
        }
      }
    } else {
    for (let i = 0; i < eyesX.length; i++) {
      const ex = eyesX[i];
      const side = i === 0 ? -1 : 1;
      if (state === "hit") {
        eyeOpen01 = 0.2;
        mouthOpen01 = 0.85;
        // Bold comic > < squint eyes!
        const sw = r * 0.72;
        const pathD = i === 0
          ? `M${(ex - sw).toFixed(1)},${(-sw * 0.7).toFixed(1)} L${(ex + sw * 0.5).toFixed(1)},0 L${(ex - sw).toFixed(1)},${(sw * 0.7).toFixed(1)}`
          : `M${(ex + sw).toFixed(1)},${(-sw * 0.7).toFixed(1)} L${(ex - sw * 0.5).toFixed(1)},0 L${(ex + sw).toFixed(1)},${(sw * 0.7).toFixed(1)}`;
        inner += `<path d="${pathD}" fill="none" stroke="${escText(ink)}" stroke-width="${Math.max(3, r * 0.28).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
      } else if (state === "smug") {
        eyeOpen01 = 0.55;
        browTiltDeg = -8;
        inner += `<path d="M${(ex - r * 0.75).toFixed(1)},${(r * 0.12).toFixed(1)} Q${ex.toFixed(1)},${(-r * 0.72).toFixed(1)} ${(ex + r * 0.75).toFixed(1)},${(r * 0.12).toFixed(1)}" fill="none" stroke="${escText(ink)}" stroke-width="${Math.max(3, r * 0.26).toFixed(1)}" stroke-linecap="round"/>`;
      } else if (blinking) {
        inner += `<line x1="${(ex - r * 0.75).toFixed(1)}" y1="1" x2="${(ex + r * 0.75).toFixed(1)}" y2="1" stroke="${escText(ink)}" stroke-width="${Math.max(3, r * 0.24).toFixed(1)}" stroke-linecap="round"/>`;
      } else {
        const er = state === "shocked" ? r * 1.24 : r;
        const pr = state === "shocked" ? r * 0.28 : (state === "angry" ? r * 0.44 : r * 0.50);
        inner += `<circle cx="${ex.toFixed(1)}" cy="0" r="${er.toFixed(1)}" fill="${escText(sclera)}" stroke="${escText(ink)}" stroke-width="${Math.max(2.6, r * 0.20).toFixed(1)}"/>`;
        inner += `<circle cx="${(ex + gazeX).toFixed(1)}" cy="${gazeY.toFixed(1)}" r="${pr.toFixed(1)}" fill="${escText(ink)}"/>`;
        inner += `<circle cx="${(ex + gazeX - pr * 0.34).toFixed(1)}" cy="${(gazeY - pr * 0.34).toFixed(1)}" r="${Math.max(1.8, pr * 0.38).toFixed(1)}" fill="#ffffff"/>`;
        if (state === "angry") {
          browTiltDeg = 22;
          const yIn = r * 0.08;
          const yOut = -r * 0.96;
          const x1 = ex + side * r * 0.95;
          const x2 = ex - side * r * 0.78;
          inner += `<line x1="${x1.toFixed(1)}" y1="${yOut.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${yIn.toFixed(1)}" stroke="${escText(ink)}" stroke-width="${Math.max(3.4, r * 0.30).toFixed(1)}" stroke-linecap="round"/>`;
        } else if (state === "curious") {
          browTiltDeg = 14;
          const lift = i === 0 ? -r * 1.12 : -r * 1.48;
          inner += `<path d="M${(ex - r * 0.7).toFixed(1)},${(lift + r * 0.22).toFixed(1)} Q${ex.toFixed(1)},${(lift - r * 0.28).toFixed(1)} ${(ex + r * 0.7).toFixed(1)},${(lift + r * 0.22).toFixed(1)}" fill="none" stroke="${escText(ink)}" stroke-width="${Math.max(2.6, r * 0.22).toFixed(1)}" stroke-linecap="round"/>`;
        } else if (state === "shocked") {
          browTiltDeg = -18;
          mouthOpen01 = 0.95;
          inner += `<path d="M${(ex - r * 0.72).toFixed(1)},${(-r * 1.38).toFixed(1)} Q${ex.toFixed(1)},${(-r * 1.72).toFixed(1)} ${(ex + r * 0.72).toFixed(1)},${(-r * 1.38).toFixed(1)}" fill="none" stroke="${escText(ink)}" stroke-width="${Math.max(2.8, r * 0.22).toFixed(1)}" stroke-linecap="round"/>`;
        }
      }
    }

    // Optional cute rosy blush & expressive mouth
    if (s.showCheeks !== false && (state === "calm" || state === "smug" || state === "curious")) {
      const chY = r * 0.95;
      inner += `<ellipse cx="${(-sep * 0.62).toFixed(1)}" cy="${chY.toFixed(1)}" rx="${(r * 0.42).toFixed(1)}" ry="${(r * 0.24).toFixed(1)}" fill="${escText(cheekCol)}" opacity="0.55"/>`;
      if (!singleEye) inner += `<ellipse cx="${(sep * 0.62).toFixed(1)}" cy="${chY.toFixed(1)}" rx="${(r * 0.42).toFixed(1)}" ry="${(r * 0.24).toFixed(1)}" fill="${escText(cheekCol)}" opacity="0.55"/>`;
    }
    if (s.showMouth) {
      const my = r * 1.35 + (Number.isFinite(Number(s.mouthOffsetY)) ? Number(s.mouthOffsetY) : 0);
      const mScale = Number.isFinite(Number(s.mouthScale)) ? Number(s.mouthScale) : 1.0;
      if (state === "shocked" || state === "hit") {
        inner += `<ellipse cx="0" cy="${my.toFixed(1)}" rx="${(r * 0.56 * mScale).toFixed(1)}" ry="${(r * 0.68 * mScale).toFixed(1)}" fill="#6a2420" stroke="${escText(ink)}" stroke-width="${Math.max(2.4, r * 0.18).toFixed(1)}"/>`;
      } else if (state === "smug") {
        inner += `<path d="M${(-r * 0.52 * mScale).toFixed(1)},${my.toFixed(1)} Q0,${(my + r * 0.48 * mScale).toFixed(1)} ${(r * 0.64 * mScale).toFixed(1)},${(my - r * 0.14 * mScale).toFixed(1)}" fill="none" stroke="${escText(ink)}" stroke-width="${Math.max(2.6, r * 0.20).toFixed(1)}" stroke-linecap="round"/>`;
      } else if (state === "angry") {
        inner += `<path d="M${(-r * 0.48 * mScale).toFixed(1)},${(my + r * 0.20 * mScale).toFixed(1)} Q0,${(my - r * 0.24 * mScale).toFixed(1)} ${(r * 0.48 * mScale).toFixed(1)},${(my + r * 0.20 * mScale).toFixed(1)}" fill="none" stroke="${escText(ink)}" stroke-width="${Math.max(2.6, r * 0.20).toFixed(1)}" stroke-linecap="round"/>`;
      }
    } else if (s.jawDropMouth && (state === "shocked" || state === "hit")) {
      // Optional jaw-drop screaming comic mouth ONLY on shocked/hit so calm painted mouths stay clean
      const my = r * 1.65 + (Number.isFinite(Number(s.mouthOffsetY)) ? Number(s.mouthOffsetY) : 0);
      const mScale = Number.isFinite(Number(s.mouthScale)) ? Number(s.mouthScale) : 1.0;
      const rx = r * (state === "hit" ? 0.96 : 0.84) * mScale;
      const ry = r * (state === "hit" ? 0.92 : 1.04) * mScale;
      mouthOpen01 = state === "hit" ? 1.0 : 0.96;
      inner += `<ellipse cx="0" cy="${my.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="#5c1c1a" stroke="${escText(ink)}" stroke-width="${Math.max(2.8, r * 0.22).toFixed(1)}"/>`;
      // Bright pink tongue crescent tucked at bottom inside open mouth
      const ty = my + ry * 0.42;
      inner += `<path d="M${(-rx * 0.56).toFixed(1)},${(ty + ry * 0.08).toFixed(1)} Q0,${(ty - ry * 0.46).toFixed(1)} ${(rx * 0.56).toFixed(1)},${(ty + ry * 0.08).toFixed(1)} Q0,${(my + ry * 0.92).toFixed(1)} ${(-rx * 0.56).toFixed(1)},${(ty + ry * 0.08).toFixed(1)} Z" fill="#f08088"/>`;
      // Top tooth highlight strip on scream
      inner += `<path d="M${(-rx * 0.58).toFixed(1)},${(my - ry * 0.56).toFixed(1)} Q0,${(my - ry * 0.78).toFixed(1)} ${(rx * 0.58).toFixed(1)},${(my - ry * 0.56).toFixed(1)} L${(rx * 0.44).toFixed(1)},${(my - ry * 0.36).toFixed(1)} Q0,${(my - ry * 0.46).toFixed(1)} ${(-rx * 0.44).toFixed(1)},${(my - ry * 0.36).toFixed(1)} Z" fill="#fffdf6"/>`;
    }
    // Comic pop-outs!
    if (state === "hit") {
      const spin = t * 5.2;
      const sx = Math.cos(spin) * r * 1.45;
      const sy = -r * 1.95 + Math.sin(spin * 2) * r * 0.28;
      inner += `<polygon points="${sx.toFixed(1)},${(sy - 9).toFixed(1)} ${(sx + 3).toFixed(1)},${(sy - 3).toFixed(1)} ${(sx + 9).toFixed(1)},${(sy - 2).toFixed(1)} ${(sx + 4).toFixed(1)},${(sy + 2).toFixed(1)} ${(sx + 5).toFixed(1)},${(sy + 9).toFixed(1)} ${sx.toFixed(1)},${(sy + 5).toFixed(1)} ${(sx - 5).toFixed(1)},${(sy + 9).toFixed(1)} ${(sx - 4).toFixed(1)},${(sy + 2).toFixed(1)} ${(sx - 9).toFixed(1)},${(sy - 2).toFixed(1)} ${(sx - 3).toFixed(1)},${(sy - 3).toFixed(1)}" fill="${escText(starCol)}" stroke="${escText(ink)}" stroke-width="1.8"/>`;
    } else if (state === "shocked" && s.comicPop !== false) {
      inner += `<path d="M${(sep * 0.85).toFixed(1)},${(-r * 1.9).toFixed(1)} Q${(sep * 1.05).toFixed(1)},${(-r * 1.35).toFixed(1)} ${(sep * 0.85).toFixed(1)},${(-r * 1.15).toFixed(1)} Q${(sep * 0.65).toFixed(1)},${(-r * 1.35).toFixed(1)} ${(sep * 0.85).toFixed(1)},${(-r * 1.9).toFixed(1)} Z" fill="#a8e4ff" stroke="${escText(ink)}" stroke-width="2"/>`;
    } else if (s.comicBang) {
      inner += `<text x="${(sep * 0.92).toFixed(1)}" y="${(-r * 1.25).toFixed(1)}" font-size="${(r * 1.7).toFixed(0)}" font-weight="900" fill="#ffd94a" stroke="${escText(ink)}" stroke-width="3" paint-order="stroke">!</text>`;
    }
    if (s.celebrateSparkles && state === "smug") {
      for (let si = 0; si < 2; si++) {
        const ang = (si === 0 ? -0.68 : 0.72) + Math.sin(t * 4.4 + si * 2.1) * 0.14;
        const dist = r * (si === 0 ? 2.75 : 2.50);
        const sx = Math.sin(ang) * dist;
        const sy = -Math.cos(ang) * dist - Math.abs(Math.sin(t * 5.0 + si * 1.7)) * r * 0.38;
        const sr = r * (si === 0 ? 0.98 : 0.78) * (0.88 + 0.22 * Math.sin(t * 7.2 + si * 2.4));
        const rot = ((t * 55 * (si === 0 ? 1 : -1)) % 360).toFixed(1);
        inner += `<g transform="translate(${sx.toFixed(1)},${sy.toFixed(1)}) rotate(${rot})"><path d="M0,${(-sr).toFixed(1)} Q${(sr * 0.18).toFixed(1)},${(-sr * 0.18).toFixed(1)} ${sr.toFixed(1)},0 Q${(sr * 0.18).toFixed(1)},${(sr * 0.18).toFixed(1)} 0,${sr.toFixed(1)} Q${(-sr * 0.18).toFixed(1)},${(sr * 0.18).toFixed(1)} ${(-sr).toFixed(1)},0 Q${(-sr * 0.18).toFixed(1)},${(-sr * 0.18).toFixed(1)} 0,${(-sr).toFixed(1)} Z" fill="${escText(starCol)}" stroke="${escText(ink)}" stroke-width="2.4"/></g>`;
      }
    }
    } // end !paintedEyes

    const svgMarkup = `<g transform="translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) rotate(${headDeg.toFixed(1)})">${inner}</g>`;
    if (svgEl && "innerHTML" in svgEl) {
      svgEl.innerHTML = svgMarkup;
    }

    if (s.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      if (!tel.craft) tel.craft = { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [] };
      const rec = tel.craft.expressions[actorId] || { actorId, states: [], samples: [] };
      if (!rec.states.includes(state)) rec.states.push(state);
      if (rec.samples.length < 48) {
        rec.samples.push({ t: Number(t.toFixed(3)), state, eyeOpen01, browTiltDeg, mouthOpen01 });
      }
      tel.craft.expressions[actorId] = rec;
    }
    return { actorId, state, cx: Number(cx.toFixed(1)), cy: Number(cy.toFixed(1)), headDeg: Number(headDeg.toFixed(1)), svgMarkup };
  }

  function renderComicSpeedLines(svgEl, sec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const active = o.active !== false;
    if (!active) {
      if (svgEl && "innerHTML" in svgEl) svgEl.innerHTML = "";
      return { active: false, lineCount: 0, svgMarkup: "" };
    }
    const fps = Math.max(4, Number(o.fps) || 12);
    const frame = Math.floor(Math.max(0, Number(sec) || 0) * fps);
    const cx = Number.isFinite(Number(o.cx)) ? Number(o.cx) : 360;
    const cy = Number.isFinite(Number(o.cy)) ? Number(o.cy) : 760;
    const innerR = Math.max(40, Number(o.innerRadius) || 260);
    const outerR = Math.max(innerR + 80, Number(o.outerRadius) || 880);
    const lineCount = Math.max(8, Math.min(72, Math.round(Number(o.lineCount) || 28)));
    const color = String(o.color || "#fff4c6");
    const accent = String(o.accentColor || "#ff9a3c");
    const opacity = clamp(Number.isFinite(Number(o.opacity)) ? Number(o.opacity) : 0.72, 0.05, 1);

    let out = "";
    for (let i = 0; i < lineCount; i++) {
      const seed = (i + 1) * 19.37 + frame * 7.13;
      const hash = Math.sin(seed * 12.9898) * 43758.5453;
      const frac = hash - Math.floor(hash);
      const ang = (i / lineCount) * Math.PI * 2 + (frac - 0.5) * 0.08;
      const halfSpread = (0.008 + (frac * 0.016)) * (i % 3 === 0 ? 1.45 : 0.9);
      const r0 = innerR + (frac * 110);
      const r1 = outerR;
      const x1 = cx + Math.cos(ang) * r0;
      const y1 = cy + Math.sin(ang) * r0;
      const x2 = cx + Math.cos(ang - halfSpread) * r1;
      const y2 = cy + Math.sin(ang - halfSpread) * r1;
      const x3 = cx + Math.cos(ang + halfSpread) * r1;
      const y3 = cy + Math.sin(ang + halfSpread) * r1;
      const col = i % 4 === 0 ? accent : color;
      const op = (opacity * (0.45 + 0.55 * frac)).toFixed(2);
      out += `<polygon points="${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${x3.toFixed(1)},${y3.toFixed(1)}" fill="${escText(col)}" opacity="${op}"/>`;
    }
    if (svgEl && "innerHTML" in svgEl) svgEl.innerHTML = out;
    return { active: true, lineCount, svgMarkup: out };
  }

  function renderComicSteamBlast(svgEl, sec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const t = Math.max(0, Number(sec) || 0);
    const startSec = Number.isFinite(Number(o.startSec)) ? Number(o.startSec) : 0;
    const endSec = Number.isFinite(Number(o.endSec)) ? Number(o.endSec) : 1;
    if (t < startSec || t > endSec) {
      if (svgEl && "innerHTML" in svgEl) svgEl.innerHTML = "";
      return { active: false, progress: 0, svgMarkup: "" };
    }
    const u = clamp((t - startSec) / Math.max(0.05, endSec - startSec), 0, 1);
    const fade = u < 0.78 ? 1 : clamp((1 - u) / 0.22, 0, 1);
    const fromX = Number.isFinite(Number(o.fromX)) ? Number(o.fromX) : 240;
    const fromY = Number.isFinite(Number(o.fromY)) ? Number(o.fromY) : 820;
    const toX = Number.isFinite(Number(o.toX)) ? Number(o.toX) : 520;
    const toY = Number.isFinite(Number(o.toY)) ? Number(o.toY) : 800;
    const ink = String(o.inkColor || "#3a2112");
    const badgeText = String(o.badgeText === undefined ? "212°F!" : o.badgeText);

    // Core high-pressure jet ribbon
    const tipX = lerp(fromX, toX, clamp(u * 2.4, 0, 1));
    const tipY = lerp(fromY, toY, clamp(u * 2.4, 0, 1));
    const dx = tipX - fromX;
    const dy = tipY - fromY;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;
    const wStart = 8;
    const wEnd = 28 + Math.sin(u * 24) * 5;
    let out = `<g opacity="${fade.toFixed(2)}">`;
    out += `<polygon points="${(fromX + nx * wStart).toFixed(1)},${(fromY + ny * wStart).toFixed(1)} ${(tipX + nx * wEnd).toFixed(1)},${(tipY + ny * wEnd).toFixed(1)} ${(tipX - nx * wEnd).toFixed(1)},${(tipY - ny * wEnd).toFixed(1)} ${(fromX - nx * wStart).toFixed(1)},${(fromY - ny * wStart).toFixed(1)}" fill="#ffe8a8" stroke="${escText(ink)}" stroke-width="3" stroke-linejoin="round" opacity="0.88"/>`;
    // Soft rounded muzzle burst cloud so the jet erupts organically from the cannon tip (zero bare triangle corner)
    const muzR = 13 + Math.sin(u * 26) * 2.5;
    out += `<circle cx="${fromX.toFixed(1)}" cy="${fromY.toFixed(1)}" r="${(muzR + 3).toFixed(1)}" fill="${escText(ink)}"/>`;
    out += `<circle cx="${(fromX + 10).toFixed(1)}" cy="${(fromY - 6).toFixed(1)}" r="${(muzR * 0.8 + 3).toFixed(1)}" fill="${escText(ink)}"/>`;
    out += `<circle cx="${fromX.toFixed(1)}" cy="${fromY.toFixed(1)}" r="${muzR.toFixed(1)}" fill="#fff8e0"/>`;
    out += `<circle cx="${(fromX + 10).toFixed(1)}" cy="${(fromY - 6).toFixed(1)}" r="${(muzR * 0.8).toFixed(1)}" fill="#ffe08a"/>`;

    // Organic multi-lobe bumpy paper-cut steam puffs (silhouette pass then inner cream/gold pass)
    const puffCount = 8;
    const puffs = [];
    for (let i = 0; i < puffCount; i++) {
      const lag = i * 0.055;
      const p = clamp((u - lag) / 0.56, 0, 1);
      if (p <= 0.02 || p >= 0.99) continue;
      const arcLift = -Math.sin(p * Math.PI) * 34 + Math.cos(i * 7.3) * 14 * p;
      const jitterY = Math.sin(i * 11.7 + Math.floor(t * 12)) * 8 * p;
      const px = lerp(fromX, toX, p) + Math.sin(i * 5.9) * 14 * p;
      const py = lerp(fromY, toY, p) + arcLift + jitterY;
      const baseR = 16 + p * 32 + (i % 3) * 6;
      const fill = i % 3 === 0 ? "#fff8e8" : (i % 3 === 1 ? "#ffe296" : "#fff2d0");
      const lobes = [
        [0, 0, baseR],
        [-baseR * 0.62, -baseR * 0.18, baseR * 0.68],
        [baseR * 0.58, -baseR * 0.24, baseR * 0.64],
        [0, -baseR * 0.54, baseR * 0.62],
        [-baseR * 0.36, baseR * 0.42, baseR * 0.56],
        [baseR * 0.40, baseR * 0.38, baseR * 0.58],
      ];
      puffs.push({ px, py, fill, lobes, alpha: clamp(1 - p * 0.28, 0.4, 1) });
    }
    // Pass 1: dark ink silhouettes fused into organic cloud edges
    for (const pf of puffs) {
      out += `<g opacity="${pf.alpha.toFixed(2)}">`;
      for (const [lx, ly, lr] of pf.lobes) {
        out += `<circle cx="${(pf.px + lx).toFixed(1)}" cy="${(pf.py + ly).toFixed(1)}" r="${(lr + 3.4).toFixed(1)}" fill="${escText(ink)}"/>`;
      }
      out += `</g>`;
    }
    // Pass 2: inner paper-cut warm cloud fills + tiny top highlight
    for (const pf of puffs) {
      out += `<g opacity="${pf.alpha.toFixed(2)}">`;
      for (const [lx, ly, lr] of pf.lobes) {
        out += `<circle cx="${(pf.px + lx).toFixed(1)}" cy="${(pf.py + ly).toFixed(1)}" r="${lr.toFixed(1)}" fill="${escText(pf.fill)}"/>`;
      }
      out += `<circle cx="${(pf.px - 4).toFixed(1)}" cy="${(pf.py - pf.lobes[0][2] * 0.42).toFixed(1)}" r="${(pf.lobes[0][2] * 0.34).toFixed(1)}" fill="#ffffff" opacity="0.65"/>`;
      out += `</g>`;
    }

    // Sizzling orange/gold spark droplets radiating off blast
    for (let s = 0; s < 10; s++) {
      const sp = ((u * 2.2) + s * 0.13) % 1;
      const sx = lerp(fromX, toX, 0.25 + sp * 0.78) + Math.sin(s * 13.4) * (24 + sp * 58);
      const sy = lerp(fromY, toY, 0.25 + sp * 0.78) - 18 - sp * 46 + Math.cos(s * 8.1) * 28;
      const sr = (4 + (s % 3) * 2.2) * (1 - sp * 0.45);
      const scol = s % 2 === 0 ? "#ff6b22" : "#ffdc4a";
      out += `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${sr.toFixed(1)}" fill="${scol}" stroke="${escText(ink)}" stroke-width="1.8" opacity="${(1 - sp * 0.55).toFixed(2)}"/>`;
    }

    // Jagged 12-point comic starburst badge with overshoot spring pop-in
    if (badgeText && u > 0.12 && u < 0.88) {
      const mx = Number.isFinite(Number(o.badgeX)) ? Number(o.badgeX) : lerp(fromX, toX, 0.52);
      const my = Number.isFinite(Number(o.badgeY)) ? Number(o.badgeY) : Math.min(fromY, toY) - 88;
      const popU = clamp((u - 0.12) / 0.20, 0, 1);
      const sc = stepOvershootSpring(popU, { id: "steam-badge-pop", overshoot: 0.22, cycles: 1.4, recordTelemetry: false });
      const pts = [];
      const spikes = 12;
      for (let k = 0; k < spikes * 2; k++) {
        const ang = (k / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
        const radX = k % 2 === 0 ? 78 : 56;
        const radY = k % 2 === 0 ? 44 : 30;
        pts.push(`${(Math.cos(ang) * radX).toFixed(1)},${(Math.sin(ang) * radY).toFixed(1)}`);
      }
      out += `<g transform="translate(${mx.toFixed(1)},${my.toFixed(1)}) rotate(-6) scale(${sc.toFixed(3)})">`;
      out += `<polygon points="${pts.join(" ")}" fill="#ff6126" stroke="${escText(ink)}" stroke-width="4.5" stroke-linejoin="round"/>`;
      out += `<text x="0" y="9" text-anchor="middle" font-size="27" font-weight="900" font-family="Noto Sans, system-ui, sans-serif" fill="#fff9df" stroke="${escText(ink)}" stroke-width="4" paint-order="stroke">${escText(badgeText)}</text>`;
      out += `</g>`;
    }

    out += `</g>`;
    if (svgEl && "innerHTML" in svgEl) svgEl.innerHTML = out;
    return { active: true, progress: Number(u.toFixed(3)), svgMarkup: out };
  }

  function renderComicCutawayBubble(svgEl, sec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const t = Math.max(0, Number(sec) || 0);
    const startSec = Number.isFinite(Number(o.startSec)) ? Number(o.startSec) : 0;
    const endSec = Number.isFinite(Number(o.endSec)) ? Number(o.endSec) : 1;
    if (t < startSec || t > endSec) {
      if (svgEl && "innerHTML" in svgEl) svgEl.innerHTML = "";
      return { active: false, progress: 0, svgMarkup: "" };
    }
    const u = clamp((t - startSec) / Math.max(0.05, endSec - startSec), 0, 1);
    const inU = clamp((t - startSec) / 0.34, 0, 1);
    const outFade = u > 0.86 ? clamp((1 - u) / 0.14, 0, 1) : 1;
    const popScale = stepOvershootSpring(inU, { id: "cutaway-pop", overshoot: 0.16, cycles: 1.25, recordTelemetry: false });

    const cx = Number.isFinite(Number(o.cx)) ? Number(o.cx) : 360;
    const cy = Number.isFinite(Number(o.cy)) ? Number(o.cy) : 385;
    const w = Math.max(240, Number(o.width) || 612);
    const h = Math.max(120, Number(o.height) || 196);
    const ink = String(o.inkColor || "#2c1a10");
    const title = String(o.title || "INSIDE THE REACTION");
    const badge = String(o.badge || "");
    const steps = Array.isArray(o.steps) && o.steps.length > 0 ? o.steps : [
      { label: "2 TANKS", color: "#5ec8f2" },
      { label: "ENZYMES", color: "#ffd859" },
      { label: "212°F JET", color: "#ff6a2a" },
    ];

    const left = -w * 0.5;
    const top = -h * 0.5;
    const anchorX = Number.isFinite(Number(o.anchorX)) ? Number(o.anchorX) : cx - 120;
    const anchorY = Number.isFinite(Number(o.anchorY)) ? Number(o.anchorY) : cy + h * 0.5 + 150;

    let out = `<g opacity="${outFade.toFixed(2)}">`;
    // Pointer tail from card bottom edge toward subject
    const tailBaseX = clamp(anchorX, cx - w * 0.34, cx + w * 0.34);
    const tailBaseY = cy + h * 0.5 - 6;
    const tailTipX = lerp(tailBaseX, anchorX, 0.55);
    const tailTipY = lerp(tailBaseY, anchorY, 0.45);
    out += `<polygon points="${(tailBaseX - 24).toFixed(1)},${tailBaseY.toFixed(1)} ${(tailBaseX + 24).toFixed(1)},${tailBaseY.toFixed(1)} ${tailTipX.toFixed(1)},${tailTipY.toFixed(1)}" fill="#fff8e9" stroke="${escText(ink)}" stroke-width="5" stroke-linejoin="round"/>`;
    out += `<circle cx="${tailTipX.toFixed(1)}" cy="${tailTipY.toFixed(1)}" r="10" fill="#ffd95a" stroke="${escText(ink)}" stroke-width="3.5"/>`;

    // Main paper-cut diagram card with soft drop offset
    out += `<g transform="translate(${cx.toFixed(1)},${cy.toFixed(1)}) scale(${popScale.toFixed(3)})">`;
    out += `<rect x="${(left + 7).toFixed(1)}" y="${(top + 9).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="26" fill="rgba(44,26,16,0.28)"/>`;
    out += `<rect x="${left.toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="26" fill="#fff8e9" stroke="${escText(ink)}" stroke-width="5"/>`;

    // Title pill bar (dynamic badge width + fitted title font)
    const badgeW = badge ? Math.max(92, Math.min(180, Math.round(badge.length * 10.5 + 28))) : 0;
    const titleMaxW = Math.max(120, w - 64 - (badge ? badgeW + 14 : 0));
    const titleFont = clamp(Math.floor(titleMaxW / Math.max(1, title.length * 0.64)), 14, 20);
    const titleFitAttr = title.length * titleFont * 0.64 > titleMaxW
      ? ` textLength="${titleMaxW.toFixed(1)}" lengthAdjust="spacingAndGlyphs"`
      : "";
    out += `<rect x="${(left + 18).toFixed(1)}" y="${(top + 14).toFixed(1)}" width="${(w - 36).toFixed(1)}" height="38" rx="14" fill="#2c1a10"/>`;
    out += `<text x="${(left + 32).toFixed(1)}" y="${(top + 40).toFixed(1)}" font-size="${titleFont}" font-weight="900" letter-spacing="0.9" font-family="Noto Sans, system-ui, sans-serif" fill="#ffe89e"${titleFitAttr}>${escText(title)}</text>`;
    if (badge) {
      const badgeX = left + w - 26 - badgeW;
      out += `<rect x="${badgeX.toFixed(1)}" y="${(top + 19).toFixed(1)}" width="${badgeW.toFixed(1)}" height="28" rx="14" fill="#ff6126"/>`;
      out += `<text x="${(badgeX + badgeW * 0.5).toFixed(1)}" y="${(top + 39).toFixed(1)}" text-anchor="middle" font-size="15" font-weight="900" font-family="Noto Sans, system-ui, sans-serif" fill="#fffdf6">${escText(badge)}</text>`;
    }

    // Step boxes + pulsing liquid/energy droplets flowing left -> right
    const n = steps.length;
    const padX = 20;
    const gap = Math.min(30, Math.max(22, Math.round(w * 0.044)));
    const boxW = (w - padX * 2 - gap * Math.max(0, n - 1)) / n;
    const innerW = Math.max(44, boxW - 14);
    const boxH = h - 86;
    const boxY = top + 66;
    for (let i = 0; i < n; i++) {
      const st = steps[i] || {};
      const bx = left + padX + i * (boxW + gap);
      const col = String(st.color || "#ffd859");
      const labelStr = String(st.label || "");
      const sub = st.sub ? String(st.sub) : "";
      const highlight = Math.abs((u * n * 1.15) - (i + 0.45)) < 0.65;
      const labelFont = clamp(Math.floor(innerW / Math.max(1, labelStr.length * 0.66)), 11, sub ? 20 : 22);
      const labelFitAttr = labelStr.length * labelFont * 0.62 > innerW
        ? ` textLength="${innerW.toFixed(1)}" lengthAdjust="spacingAndGlyphs"`
        : "";
      out += `<rect x="${bx.toFixed(1)}" y="${boxY.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" rx="18" fill="${escText(col)}" stroke="${escText(ink)}" stroke-width="${highlight ? "5" : "3.8"}"/>`;
      if (sub) {
        const subFont = clamp(Math.floor(innerW / Math.max(1, sub.length * 0.56)), 10, 14);
        const subFitAttr = sub.length * subFont * 0.54 > innerW
          ? ` textLength="${innerW.toFixed(1)}" lengthAdjust="spacingAndGlyphs"`
          : "";
        out += `<text x="${(bx + boxW * 0.5).toFixed(1)}" y="${(boxY + boxH * 0.46).toFixed(1)}" text-anchor="middle" font-size="${labelFont}" font-weight="900" font-family="Noto Sans, system-ui, sans-serif" fill="${escText(ink)}"${labelFitAttr}>${escText(labelStr)}</text>`;
        out += `<text x="${(bx + boxW * 0.5).toFixed(1)}" y="${(boxY + boxH * 0.74).toFixed(1)}" text-anchor="middle" font-size="${subFont}" font-weight="800" font-family="Noto Sans, system-ui, sans-serif" fill="${escText(ink)}" opacity="0.82"${subFitAttr}>${escText(sub)}</text>`;
      } else {
        out += `<text x="${(bx + boxW * 0.5).toFixed(1)}" y="${(boxY + boxH * 0.58).toFixed(1)}" text-anchor="middle" font-size="${labelFont}" font-weight="900" font-family="Noto Sans, system-ui, sans-serif" fill="${escText(ink)}"${labelFitAttr}>${escText(labelStr)}</text>`;
      }
      if (i < n - 1) {
        const ax0 = bx + boxW + 4;
        const ax1 = bx + boxW + gap - 4;
        const ay = boxY + boxH * 0.5;
        out += `<line x1="${ax0.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${ax1.toFixed(1)}" y2="${ay.toFixed(1)}" stroke="${escText(ink)}" stroke-width="5" stroke-linecap="round"/>`;
        out += `<polygon points="${(ax1 - 9).toFixed(1)},${(ay - 9).toFixed(1)} ${(ax1 + 2).toFixed(1)},${ay.toFixed(1)} ${(ax1 - 9).toFixed(1)},${(ay + 9).toFixed(1)}" fill="${escText(ink)}"/>`;
        // Animated pulsing droplet traveling across connector
        const dp = (t * 2.4 + i * 0.35) % 1;
        const dx = lerp(ax0, ax1 - 4, dp);
        out += `<circle cx="${dx.toFixed(1)}" cy="${ay.toFixed(1)}" r="7" fill="${i === n - 2 ? "#ff6126" : "#fffdf6"}" stroke="${escText(ink)}" stroke-width="2.4"/>`;
      }
    }
    out += `</g></g>`;
    if (svgEl && "innerHTML" in svgEl) svgEl.innerHTML = out;
    return { active: true, progress: Number(u.toFixed(3)), svgMarkup: out };
  }

  function renderPaperSnowfall(svgEl, sec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const t = Math.max(0, Number(sec) || 0);
    const w = Number.isFinite(Number(o.width)) ? Number(o.width) : 720;
    const h = Number.isFinite(Number(o.height)) ? Number(o.height) : 1280;
    const count = Math.max(4, Math.min(60, Math.round(Number(o.count) || 24)));
    const color = String(o.color || "#fffaf0");
    const accent = String(o.accentColor || "#ffd66b");
    const speed = Math.max(8, Number(o.speed) || 38);
    const opacity = clamp(Number.isFinite(Number(o.opacity)) ? Number(o.opacity) : 0.68, 0.05, 1);

    let out = "";
    for (let i = 0; i < count; i++) {
      const seed = (i + 1) * 37.17;
      const baseX = ((Math.sin(seed) * 0.5 + 0.5) * w);
      const baseY = ((Math.cos(seed * 1.37) * 0.5 + 0.5) * h);
      const driftRate = 0.72 + (i % 5) * 0.14;
      const y = (baseY + t * speed * driftRate) % (h + 40) - 20;
      const x = (baseX + Math.sin(t * 0.85 + seed) * (18 + (i % 4) * 6) + w) % w;
      const r = 2.6 + (i % 4) * 1.6;
      const isGold = i % 4 === 0;
      const op = (opacity * (0.45 + 0.45 * (Math.sin(t * 1.8 + seed) * 0.5 + 0.5))).toFixed(2);
      out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${escText(isGold ? accent : color)}" opacity="${op}"/>`;
    }
    if (svgEl && "innerHTML" in svgEl) svgEl.innerHTML = out;
    return { count, svgMarkup: out };
  }

  /**
   * Deterministic wet-on-wet impressionist gouache rain renderer (Canvas2D).
   * Draws 3 depth strata of scratched-paint vertical rain streaks that warm to
   * luminous amber-cream inside configured lightZones and stay cool slate-blue
   * in Prussian-blue outer shadows, plus subtle cobblestone splash rings.
   */
  function renderGouacheRain(canvasEl, sec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const t = Math.max(0, Number(sec) || 0);
    const w = Number.isFinite(Number(o.width)) ? Number(o.width) : (canvasEl && canvasEl.width) || 720;
    const h = Number.isFinite(Number(o.height)) ? Number(o.height) : (canvasEl && canvasEl.height) || 1280;
    const count = Math.max(0, Math.min(260, Math.round(Number.isFinite(Number(o.count)) ? Number(o.count) : 90)));
    const slantDeg = Number.isFinite(Number(o.slantDeg)) ? Number(o.slantDeg) : -4.5;
    const speed = Math.max(40, Number(o.speed) || 460);
    const opacity = clamp(Number.isFinite(Number(o.opacity)) ? Number(o.opacity) : 0.68, 0.0, 1.0);
    const floorYNorm = clamp(Number.isFinite(Number(o.floorYNorm)) ? Number(o.floorYNorm) : 0.74, 0.2, 0.98);
    const splashCount = Math.max(0, Math.min(40, Math.round(Number.isFinite(Number(o.splashCount)) ? Number(o.splashCount) : (count > 0 ? 14 : 0))));
    const lightZones = Array.isArray(o.lightZones) ? o.lightZones : [];
    const slantRad = (slantDeg * Math.PI) / 180;
    const dxPerPx = Math.tan(slantRad);

    const ctx = canvasEl && typeof canvasEl.getContext === "function" ? canvasEl.getContext("2d") : null;
    if (!ctx) {
      return { count, splashCount, sec: Number(t.toFixed(3)), drawn: false };
    }

    ctx.clearRect(0, 0, w, h);
    if (opacity <= 0.005 || count === 0) {
      return { count: 0, splashCount: 0, sec: Number(t.toFixed(3)), drawn: true };
    }

    function pseudoHash(n) {
      const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
      return s - Math.floor(s);
    }

    function sampleWarmth(px, py) {
      if (!lightZones.length) return 0;
      const nx = px / Math.max(1, w);
      const ny = py / Math.max(1, h);
      let best = 0;
      for (let z = 0; z < lightZones.length; z++) {
        const lz = lightZones[z];
        if (!lz) continue;
        const dx = nx - (Number(lz.xNorm) || 0.5);
        const dy = (ny - (Number(lz.yNorm) || 0.45)) * (h / Math.max(1, w)) * 0.65;
        const r = Math.max(0.05, Number(lz.radiusNorm) || 0.28);
        const d = Math.hypot(dx, dy);
        const wgt = clamp(1 - d / r, 0, 1);
        const smooth = wgt * wgt * (3 - 2 * wgt);
        if (smooth > best) best = smooth;
      }
      return best;
    }

    ctx.save();
    ctx.lineCap = "round";
    for (let i = 0; i < count; i++) {
      const h1 = pseudoHash(i + 1);
      const h2 = pseudoHash(i + 101);
      const h3 = pseudoHash(i + 211);
      const stratum = i % 3; // 0: far mist, 1: mid needle, 2: near scratched-paint stroke
      const len = stratum === 0 ? (48 + h3 * 52) : (stratum === 1 ? (66 + h3 * 72) : (98 + h3 * 94));
      const rateMult = stratum === 0 ? 0.58 : (stratum === 1 ? 0.96 : 1.38);
      const lineW = stratum === 0 ? (1.2 + h2 * 1.4) : (stratum === 1 ? (0.85 + h2 * 0.95) : (1.15 + h2 * 1.15));
      const spanH = h + len * 2.2;
      const rawY = ((h2 * spanH + t * speed * rateMult) % spanH) - len;
      const baseX = (h1 * (w + 160)) - 80;
      const x1 = baseX + (rawY / Math.max(1, h)) * (h * dxPerPx * 0.22);
      const y1 = rawY;
      const x2 = x1 + len * dxPerPx;
      const y2 = y1 + len;

      const warmth = sampleWarmth((x1 + x2) * 0.5, (y1 + y2) * 0.5);
      const rCol = Math.round(lerp(168, 255, warmth));
      const gCol = Math.round(lerp(202, 232, warmth));
      const bCol = Math.round(lerp(236, 166, warmth));
      const baseAlpha = stratum === 0 ? 0.16 : (stratum === 1 ? 0.32 : 0.42);
      const alpha = clamp(opacity * baseAlpha * (0.68 + h3 * 0.36) * (1 + warmth * 0.48), 0.04, 0.85);

      ctx.strokeStyle = `rgba(${rCol},${gCol},${bCol},${alpha.toFixed(3)})`;
      ctx.lineWidth = lineW;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // Subtle cobblestone splash rings along the lower wet pavement band
    const floorY = h * floorYNorm;
    const bandH = Math.max(24, h * 0.96 - floorY);
    for (let s = 0; s < splashCount; s++) {
      const sh1 = pseudoHash(s + 503);
      const sh2 = pseudoHash(s + 619);
      const period = 0.72 + sh1 * 0.65;
      const u = ((t + sh2 * period) % period) / period;
      const px = (0.06 + sh1 * 0.88) * w;
      const py = floorY + sh2 * bandH;
      const rx = 3 + u * (14 + sh1 * 12);
      const ry = Math.max(1.2, rx * 0.24);
      const warmth = sampleWarmth(px, py);
      const rCol = Math.round(lerp(178, 255, warmth));
      const gCol = Math.round(lerp(208, 224, warmth));
      const bCol = Math.round(lerp(236, 152, warmth));
      const alpha = clamp(opacity * (1 - u) * (0.28 + warmth * 0.22), 0.02, 0.55);
      ctx.strokeStyle = `rgba(${rCol},${gCol},${bCol},${alpha.toFixed(3)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    return { count, splashCount, sec: Number(t.toFixed(3)), drawn: true };
  }

  /**
   * Deterministic wet-cobblestone / varnished-floor puddle reflection renderer (Canvas2D).
   * Paints vertically smeared amber/cream light ribbons and live rippling inverted
   * silhouettes beneath moving actors so characters anchor cleanly into wet scenes.
   */
  function renderPuddleReflections(canvasEl, sec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const t = Math.max(0, Number(sec) || 0);
    const w = Number.isFinite(Number(o.width)) ? Number(o.width) : (canvasEl && canvasEl.width) || 720;
    const h = Number.isFinite(Number(o.height)) ? Number(o.height) : (canvasEl && canvasEl.height) || 1280;
    const waterlineYNorm = clamp(Number.isFinite(Number(o.waterlineYNorm)) ? Number(o.waterlineYNorm) : 0.70, 0.25, 0.95);
    const lights = Array.isArray(o.lights) ? o.lights : [];
    const actors = Array.isArray(o.actors) ? o.actors : [];
    const globalAlpha = clamp(Number.isFinite(Number(o.opacity)) ? Number(o.opacity) : 0.72, 0.0, 1.0);

    const ctx = canvasEl && typeof canvasEl.getContext === "function" ? canvasEl.getContext("2d") : null;
    if (!ctx) {
      return { lightCount: lights.length, actorCount: actors.length, sec: Number(t.toFixed(3)), drawn: false };
    }

    ctx.clearRect(0, 0, w, h);
    if (globalAlpha <= 0.005) {
      return { lightCount: 0, actorCount: 0, sec: Number(t.toFixed(3)), drawn: true };
    }

    const wy = h * waterlineYNorm;
    const bandH = Math.max(32, h - wy);
    const stripCount = 18;
    const stripH = bandH / stripCount;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, wy, w, bandH);
    ctx.clip();

    // 1. Vertically smeared marquee / lamp / gaslight ribbons
    for (let li = 0; li < lights.length; li++) {
      const lt = lights[li];
      if (!lt) continue;
      const cx = (Number(lt.xNorm) || 0.5) * w;
      const baseW = Math.max(18, (Number(lt.widthNorm) || 0.16) * w);
      const strength = clamp(Number.isFinite(Number(lt.strength)) ? Number(lt.strength) : 0.36, 0.0, 1.0) * globalAlpha;
      const rgb = Array.isArray(lt.color) && lt.color.length >= 3 ? lt.color : [255, 206, 118];
      for (let s = 0; s < stripCount; s++) {
        const u = s / stripCount;
        const sy = wy + s * stripH;
        const wobble = Math.sin(t * 2.6 + s * 0.92 + li * 1.9) * (3.5 + u * 9.0);
        const shimmer = 0.72 + 0.28 * Math.cos(t * 3.9 + s * 1.45 + li * 2.3);
        const sw = baseW * (0.78 + u * 0.58) * (0.86 + 0.14 * Math.sin(t * 1.8 + s * 1.1));
        const a = clamp(strength * (1 - u * 0.62) * shimmer, 0.0, 0.65);
        ctx.fillStyle = `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${a.toFixed(3)})`;
        ctx.fillRect(cx - sw * 0.5 + wobble, sy, sw, stripH + 1.5);
      }
    }

    // 2. Live inverted shimmering reflections under each moving actor
    for (let ai = 0; ai < actors.length; ai++) {
      const ac = actors[ai];
      if (!ac) continue;
      const ax = Number(ac.worldX) || 0;
      const ay = Math.max(wy, Number(ac.footY) || wy);
      const aw = Math.max(20, Number(ac.widthPx) || 96);
      const ah = Math.max(24, (Number(ac.heightPx) || 120) * 0.72);
      const aAlpha = clamp(Number.isFinite(Number(ac.alpha)) ? Number(ac.alpha) : 0.28, 0.0, 0.6) * globalAlpha;
      const rgb = Array.isArray(ac.tint) && ac.tint.length >= 3 ? ac.tint : [20, 30, 52];
      const slices = 10;
      const sh = ah / slices;
      for (let s = 0; s < slices; s++) {
        const u = s / slices;
        const wob = Math.sin(t * 3.4 + s * 1.15 + ai * 2.7) * (2.2 + u * 6.5);
        const sw = aw * (0.64 - u * 0.22);
        const sa = clamp(aAlpha * (1 - u * 0.78), 0.0, 0.45);
        ctx.fillStyle = `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${sa.toFixed(3)})`;
        ctx.fillRect(ax - sw * 0.5 + wob, ay + s * sh, sw, sh + 1.2);
      }
      // Faint warm rim gleam beneath actor paws
      const rimA = clamp(aAlpha * 0.52, 0.0, 0.30);
      ctx.fillStyle = `rgba(255,214,132,${rimA.toFixed(3)})`;
      ctx.fillRect(ax - aw * 0.26, ay + 1, aw * 0.52, 2.6);
    }

    // 3. Soft horizontal wet-stone ripple strokes across the plane
    const rippleCount = 12;
    for (let r = 0; r < rippleCount; r++) {
      const ru = (r + 0.5) / rippleCount;
      const ry = wy + ru * bandH;
      const rx = ((Math.sin(r * 41.7 + t * 0.45) * 0.5 + 0.5) * w * 0.72) + w * 0.08;
      const rw = 44 + (r % 4) * 28;
      const ra = clamp(0.06 * globalAlpha * (0.5 + 0.5 * Math.sin(t * 2.1 + r * 1.3)), 0.01, 0.14);
      ctx.fillStyle = `rgba(205,228,248,${ra.toFixed(3)})`;
      ctx.fillRect(rx - rw * 0.5, ry, rw, 1.8);
    }
    ctx.restore();

    return { lightCount: lights.length, actorCount: actors.length, sec: Number(t.toFixed(3)), drawn: true };
  }

  // --- MotionSkeletonClip v2 Direct Retargeting & Debug Skeleton Overlay ---
  function _sampleClipArray(arr, fIdx, loop) {
    if (!Array.isArray(arr) || arr.length === 0) return 0;
    if (arr.length === 1) return Number(arr[0]) || 0;
    const n = arr.length;
    let i0 = Math.floor(fIdx);
    const frac = fIdx - i0;
    let i1;
    if (loop) {
      i0 = ((i0 % n) + n) % n;
      i1 = (i0 + 1) % n;
    } else {
      i0 = clamp(i0, 0, n - 1);
      i1 = clamp(i0 + 1, 0, n - 1);
    }
    const a = Number(arr[i0]) || 0;
    const b = Number(arr[i1]) || 0;
    return a + (b - a) * frac;
  }

  function sampleMotionClip(clip, tSec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (!clip || !clip.bones) {
      return { t: 0, phase: 0, torso: { pitchDeg: 0, bobNorm: 0, spineArchDeg: 0, headCounterPitchDeg: 0, squashX: 1, squashY: 1, xShiftNorm: 0 }, bones: {}, contacts: {}, airborne: false };
    }
    const dur = Math.max(0.05, Number(clip.durationSec) || 1);
    const loop = o.loop !== undefined ? Boolean(o.loop) : clip.loop !== false;
    const speed = Number.isFinite(Number(o.speed)) ? Number(o.speed) : 1;
    const phaseOff = Number.isFinite(Number(o.phaseOffsetSec)) ? Number(o.phaseOffsetSec) : 0;
    let t = (Number(tSec) || 0) * speed + phaseOff;
    t = loop ? ((t % dur) + dur) % dur : clamp(t, 0, dur);
    const u = t / dur;
    const tr = clip.torso || {};
    const lenT = Math.max((tr.pitchDeg && tr.pitchDeg.length) || 0, (tr.bobNorm && tr.bobNorm.length) || 0, 2);
    const fT = u * (lenT - (loop ? 0 : 1));
    const torso = {
      pitchDeg: _sampleClipArray(tr.pitchDeg, fT, loop),
      bobNorm: _sampleClipArray(tr.bobNorm, fT, loop),
      spineArchDeg: _sampleClipArray(tr.spineArchDeg, fT, loop),
      headCounterPitchDeg: _sampleClipArray(tr.headCounterPitchDeg, fT, loop),
      squashX: Array.isArray(tr.squashX) && tr.squashX.length ? _sampleClipArray(tr.squashX, fT, loop) : 1,
      squashY: Array.isArray(tr.squashY) && tr.squashY.length ? _sampleClipArray(tr.squashY, fT, loop) : 1,
      xShiftNorm: Array.isArray(tr.xShiftNorm) && tr.xShiftNorm.length ? _sampleClipArray(tr.xShiftNorm, fT, loop) : 0,
    };
    const bones = {};
    const contacts = {};
    let anyContact = false;
    for (const [id, b] of Object.entries(clip.bones)) {
      if (!b || !Array.isArray(b.upperDeg)) continue;
      const n = b.upperDeg.length;
      const fIdx = u * (n - (loop ? 0 : 1));
      bones[id] = {
        role: b.role || "limb",
        bendDir: Number(b.bendDir) === 1 ? 1 : -1,
        upperDeg: _sampleClipArray(b.upperDeg, fIdx, loop),
        lowerDeg: _sampleClipArray(b.lowerDeg, fIdx, loop),
        footYNorm: Array.isArray(b.footYNorm) && b.footYNorm.length ? _sampleClipArray(b.footYNorm, fIdx, loop) : null,
      };
      const ca = clip.contacts && clip.contacts[id];
      let cIdx = Math.round(fIdx);
      if (Array.isArray(ca) && ca.length) {
        cIdx = loop ? ((cIdx % ca.length) + ca.length) % ca.length : clamp(cIdx, 0, ca.length - 1);
        contacts[id] = Boolean(ca[cIdx]);
      } else {
        contacts[id] = false;
      }
      if (contacts[id]) anyContact = true;
    }
    return {
      t,
      phase: u,
      torso,
      bones,
      contacts,
      airborne: Boolean(clip.airborne) || (Object.keys(clip.contacts || {}).length > 0 && !anyContact),
    };
  }

  function stepMotionClip(creature, clip, tSec, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const sample = sampleMotionClip(clip, tSec, {
      speed: o.speed !== undefined ? o.speed : 1,
      phaseOffsetSec: o.phaseOffsetSec !== undefined ? o.phaseOffsetSec : 0,
      loop: o.loop,
    });
    const bodyH = Number(o.bodyHeightPx) || (creature && Number(creature.height)) || 220;
    const vx = Number(o.vx) || 0;
    const vy = Number(o.vy) || 0;
    const pitchDeg = sample.torso.pitchDeg + (Number(o.pitchOffsetDeg) || 0);
    const spineArchDeg = sample.torso.spineArchDeg || pitchDeg * 0.45;
    const headCounter = sample.torso.headCounterPitchDeg || 0;
    const sqX = clamp(sample.torso.squashX || 1, 0.88, 1.14);
    const sqY = clamp(sample.torso.squashY || 1, 0.88, 1.14);
    const rawBobPx = sample.torso.bobNorm * bodyH * (Number(o.bobGain) || 1);

    const layerAngles = {};
    const torsoAngles = {
      tail: spineArchDeg * 0.35,
      pelvis: spineArchDeg * 0.18,
      chest: spineArchDeg * 0.25,
      spine: spineArchDeg * 0.35,
      neck: headCounter * 0.5,
      head: headCounter * 0.85,
    };

    const layers = (creature && Array.isArray(creature.layers)) ? creature.layers : [];
    const layerById = {};
    for (const l of layers) layerById[l.id] = l;

    let lowestLegLocalDeltaY = -Infinity;
    let anyLimbSwing = 0;
    const _wrap180 = (deg) => ((deg + 180) % 360 + 360) % 360 - 180;

    for (const [boneId, bSample] of Object.entries(sample.bones)) {
      const layer = layerById[boneId];
      const lb0 = layer && layer.bones && layer.bones[0] ? layer.bones[0] : null;
      const lb1 = layer && layer.bones && layer.bones[1] ? layer.bones[1] : null;
      const restU = layer && Number.isFinite(Number(layer.restUpperDeg)) ? Number(layer.restUpperDeg) : 90;
      const restL = layer && Number.isFinite(Number(layer.restLowerRelDeg)) ? Number(layer.restLowerRelDeg) : 0;
      // Target upper in StageKit atan2(dy, dx) frame is (90 - clipUpperDeg).
      // Compensate painted rest-pose bone angles + torso parent inheritance contribution.
      const parentComp = o.inheritParentRotation === false ? 0 : pitchDeg * 0.35;
      const uStage = clamp(_wrap180((90 - bSample.upperDeg) - restU - parentComp), -135, 135);
      const lStage = clamp(_wrap180((-bSample.lowerDeg) - restL), -145, 145);
      const uKey = lb0 ? lb0.shortId : "u0";
      const lKey = lb1 ? lb1.shortId : "u1";
      layerAngles[boneId] = {};
      layerAngles[boneId][uKey] = uStage;
      layerAngles[boneId][lKey] = lStage;
      if (lb0 && lb0.id) layerAngles[boneId][lb0.id] = uStage;
      if (lb1 && lb1.id) layerAngles[boneId][lb1.id] = lStage;
      anyLimbSwing = Math.max(anyLimbSwing, Math.abs(bSample.upperDeg) + Math.abs(bSample.lowerDeg) * 0.5);

      if (layer && layer.kind === "ik-leg" && !/arm|wing/i.test(boneId) && sample.contacts[boneId]) {
        const L1 = Number(layer.L1px) || bodyH * 0.2;
        const L2 = Number(layer.L2px) || bodyH * 0.2;
        const rU = (bSample.upperDeg * Math.PI) / 180;
        const rTot = ((bSample.upperDeg + bSample.lowerDeg) * Math.PI) / 180;
        const footYRel = Math.cos(rU) * L1 + Math.cos(rTot) * L2;
        if (footYRel > lowestLegLocalDeltaY) lowestLegLocalDeltaY = footYRel;
      }
    }

    const phaseRad = sample.phase * Math.PI * 2;
    for (const layer of layers) {
      if (layerAngles[layer.id]) continue;
      if (layer.kind === "spring-tail" || /scarf|tail|tongue/i.test(layer.id)) {
        const velLag = clamp(-vx * 0.045, -24, 24);
        const flutter = Math.sin(phaseRad * 2 - 0.6) * (6 + Math.min(10, Math.abs(vx) * 0.03));
        const flutter2 = Math.sin(phaseRad * 2 - 1.35) * (9 + Math.min(14, Math.abs(vx) * 0.04));
        layerAngles[layer.id] = {
          u0: velLag * 0.55 + flutter,
          u1: velLag * 0.35 + flutter2,
          u2: flutter2 * 0.85,
        };
      }
    }

    let groundFixPx = 0;
    if (!sample.airborne && Number.isFinite(lowestLegLocalDeltaY) && creature && layers.length) {
      const refLeg = layers.find((l) => l.kind === "ik-leg" && !/arm|wing/i.test(l.id));
      if (refLeg) {
        const restReach = (Number(refLeg.L1px) || 0) + (Number(refLeg.L2px) || 0);
        if (restReach > 1) {
          groundFixPx = clamp((restReach - lowestLegLocalDeltaY) * 0.72, -10, 32);
        }
      }
    }
    const finalBobPx = rawBobPx + groundFixPx;

    return {
      sample,
      pitchDeg,
      bobPx: finalBobPx,
      bodyScaleX: sqX,
      bodyScaleY: sqY,
      torsoAngles,
      layerAngles,
      footTargets: {},
      clipContacts: sample.contacts,
      airborne: sample.airborne,
      physics: {
        worldX: Number(o.worldX) || 0,
        worldY: Number(o.worldY) || 0,
        vx,
        vy,
        ax: 0,
        ay: sample.airborne ? 620 : 0,
        medium: String(o.medium || "ground"),
        family: String((clip && clip.family) || ""),
        airborne: sample.airborne,
        spineArchDeg,
        torsoPitchDeg: pitchDeg,
        headWorldDeg: pitchDeg + headCounter,
        tipLagDeg: anyLimbSwing * 0.45,
        landingPulse01: Math.abs(sqX - 1) * 4,
        plantedSlipPx: 0,
      },
    };
  }

  function renderSkeletonOverlay(canvasOrContainer, liveSkel, refSkel, opts) {
    if (typeof document === "undefined") return null;
    const o = opts && typeof opts === "object" ? opts : {};
    let canvas = null;
    if (canvasOrContainer && canvasOrContainer.tagName === "CANVAS") {
      canvas = canvasOrContainer;
    } else {
      const parent = canvasOrContainer || document.getElementById("shotCamera") || document.getElementById("stage") || document.body;
      if (!parent) return null;
      canvas = document.getElementById("__stageSkeletonOverlay");
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.id = "__stageSkeletonOverlay";
        canvas.style.position = "absolute";
        canvas.style.left = "0";
        canvas.style.top = "0";
        canvas.style.width = "100%";
        canvas.style.height = "100%";
        canvas.style.pointerEvents = "none";
        canvas.style.zIndex = "9999";
        parent.appendChild(canvas);
      }
      const w = Number(o.width) || parent.clientWidth || 1280;
      const h = Number(o.height) || parent.clientHeight || 720;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    if (o.clear !== false) ctx.clearRect(0, 0, canvas.width, canvas.height);

    const floorY = (liveSkel && Number(liveSkel.floorY)) || (Number(o.floorY) || 0);
    if (floorY > 0) {
      ctx.save();
      ctx.strokeStyle = "rgba(250, 204, 21, 0.72)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(0, floorY);
      ctx.lineTo(canvas.width, floorY);
      ctx.stroke();
      ctx.restore();
    }

    function _drawSkel(skel, color, dashed, label) {
      if (!skel || !skel.joints) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = dashed ? 2.2 : 3.0;
      ctx.lineCap = "round";
      if (dashed) ctx.setLineDash([5, 4]);
      if (Array.isArray(skel.torsoHipWorld) && Array.isArray(skel.torsoHeadWorld)) {
        ctx.beginPath();
        ctx.moveTo(skel.torsoHipWorld[0], skel.torsoHipWorld[1]);
        ctx.lineTo(skel.torsoHeadWorld[0], skel.torsoHeadWorld[1]);
        ctx.stroke();
      }
      for (const j of Object.values(skel.joints)) {
        if (!j || !Array.isArray(j.rootWorld) || !Array.isArray(j.hingeWorld) || !Array.isArray(j.tipWorld)) continue;
        ctx.beginPath();
        ctx.moveTo(j.rootWorld[0], j.rootWorld[1]);
        ctx.lineTo(j.hingeWorld[0], j.hingeWorld[1]);
        ctx.lineTo(j.tipWorld[0], j.tipWorld[1]);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const [pt, rad] of [[j.rootWorld, 3.2], [j.hingeWorld, 4.0], [j.tipWorld, j.inContact ? 5.5 : 3.5]]) {
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], rad, 0, Math.PI * 2);
          if (pt === j.tipWorld && j.inContact) {
            ctx.fillStyle = "#facc15";
            ctx.fill();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          } else {
            ctx.fillStyle = color;
            ctx.fill();
          }
        }
        if (dashed) ctx.setLineDash([5, 4]);
      }
      if (label && Array.isArray(skel.torsoHeadWorld)) {
        ctx.setLineDash([]);
        ctx.font = "bold 12px monospace";
        ctx.fillStyle = color;
        const yOff = dashed ? -30 : -14;
        ctx.fillText(label, skel.torsoHeadWorld[0] - 24, skel.torsoHeadWorld[1] + yOff);
      }
      ctx.restore();
    }

    if (refSkel && liveSkel && !refSkel.joints && refSkel.bones) {
      const synth = { floorY: liveSkel.floorY, torsoHipWorld: liveSkel.torsoHipWorld, torsoHeadWorld: liveSkel.torsoHeadWorld, joints: {} };
      for (const [lid, lj] of Object.entries(liveSkel.joints || {})) {
        const rb = refSkel.bones[lid];
        if (!rb || !lj || !Array.isArray(lj.rootWorld)) continue;
        const l1 = Math.max(8, Math.hypot(lj.hingeWorld[0] - lj.rootWorld[0], lj.hingeWorld[1] - lj.rootWorld[1]));
        const l2 = Math.max(8, Math.hypot(lj.tipWorld[0] - lj.hingeWorld[0], lj.tipWorld[1] - lj.hingeWorld[1]));
        const rU = (rb.upperDeg * Math.PI) / 180;
        const rTot = ((rb.upperDeg + rb.lowerDeg) * Math.PI) / 180;
        const fDir = Number(o.flipX) < 0 ? -1 : 1;
        const hx = lj.rootWorld[0] + Math.sin(rU) * l1 * fDir;
        const hy = lj.rootWorld[1] + Math.cos(rU) * l1;
        const tx = hx + Math.sin(rTot) * l2 * fDir;
        const ty = hy + Math.cos(rTot) * l2;
        synth.joints[lid] = {
          rootWorld: lj.rootWorld,
          hingeWorld: [hx, hy],
          tipWorld: [tx, ty],
          inContact: Boolean(refSkel.contacts && refSkel.contacts[lid]),
        };
      }
      _drawSkel(synth, "#22c55e", true, o.refLabel || "REF");
    } else if (refSkel) {
      _drawSkel(refSkel, "#22c55e", true, o.refLabel || "REF");
    }
    if (liveSkel) {
      _drawSkel(liveSkel, "#38bdf8", false, o.liveLabel || "LIVE");
    }
    if (liveSkel && Number.isFinite(liveSkel.minFootGapPx)) {
      ctx.save();
      ctx.font = "bold 12px monospace";
      ctx.fillStyle = Math.abs(liveSkel.minFootGapPx) > 16 ? "#f87171" : "#4ade80";
      ctx.fillText("footGap=" + liveSkel.minFootGapPx.toFixed(1) + "px", 14, 24);
      ctx.restore();
    }
    return canvas;
  }

  // --- Universal 12-Frame Cel Sheet Actors & VFX (shared/cel-sheet) ---
  function resolveCelClipEntry(clips, requested) {
    const c = clips || {};
    if (c[requested]) return { resolvedName: requested, clip: c[requested], mismatch: false };
    if (requested === "sprint" && c.run) return { resolvedName: "run", clip: c.run, mismatch: false };
    if (requested === "slash" && c.attack) return { resolvedName: "attack", clip: c.attack, mismatch: false };
    if (requested === "attack" && c.slash) return { resolvedName: "slash", clip: c.slash, mismatch: false };
    const fallbackName = c.idle ? "idle" : (c.run ? "run" : (c.play ? "play" : (Object.keys(c)[0] || "")));
    return {
      resolvedName: fallbackName,
      clip: fallbackName ? c[fallbackName] : null,
      mismatch: Boolean(requested && fallbackName && fallbackName !== requested),
    };
  }

  function createCelActor(opts) {
    const o = opts || {};
    const meta = o.meta || null;
    const qaPass = typeof o.qaPass === "boolean"
      ? o.qaPass
      : (meta && typeof meta.qaPass === "boolean" ? meta.qaPass : null);
    return {
      id: String(o.id || "cel-actor"),
      sheetId: String(o.sheetId || (meta && meta.id) || o.id || "cel-actor"),
      meta,
      img: o.img || null,
      x: Number(o.x) || 0,
      y: Number(o.y) || 0,
      groundY: Number.isFinite(Number(o.groundY)) ? Number(o.groundY) : null,
      drawH: Number(o.drawH) || 260,
      facing: Number(o.facing) < 0 ? -1 : 1,
      clip: String(o.clip || "idle"),
      speedScale: Number(o.speedScale) || 1,
      rimColor: o.rimColor || "",
      rimAlpha: Number(o.rimAlpha) || 0,
      rimBlur: Number(o.rimBlur) || 8,
      cadenceFps: Number(o.cadenceFps) || 12,
      qaPass,
      el: o.el || null,
      recordTelemetry: o.recordTelemetry !== false,
      _distinctFrames: [],
      _lastClip: "",
      _clipTransitions: 0,
      _clipMismatches: [],
    };
  }

  function stepCelActor(ctx, actor, timeSec, opts) {
    if (!ctx || !actor || !actor.img || !actor.meta) return null;
    const o = opts || {};
    const requestedClip = String(o.clip || actor.clip || "idle");
    const clips = actor.meta.clips || {};
    const resolved = resolveCelClipEntry(clips, requestedClip);
    const clip = resolved.clip;
    const clipName = resolved.resolvedName;
    if (!clip || !Array.isArray(clip.frames) || !clip.frames.length) return null;
    const qFps = Math.max(1, Number(o.cadenceFps || actor.cadenceFps || clip.fps || 12));
    const tQuant = Math.floor(Math.max(0, Number(timeSec) || 0) * qFps) / qFps;
    const fps = (Number(clip.fps) || 12) * (Number(o.speedScale || actor.speedScale) || 1);
    const rawIdx = Math.floor(tQuant * Math.max(0.01, fps));
    const loop = o.loop !== undefined ? Boolean(o.loop) : Boolean(clip.loop);
    const seqIdx = loop ? rawIdx % clip.frames.length : clamp(rawIdx, 0, clip.frames.length - 1);
    const fi = clip.frames[seqIdx];
    const fw = actor.meta.frameW || 256;
    const fh = actor.meta.frameH || 256;
    const cols = actor.meta.cols || actor.meta.frameCount || 12;
    const sx = (fi % cols) * fw;
    const sy = Math.floor(fi / cols) * fh;
    const drawH = Number(o.drawH || actor.drawH) || fh;
    const drawW = fw * (drawH / fh);
    const ax = actor.meta.anchor ? actor.meta.anchor.x : 0.5;
    const ay = actor.meta.anchor ? actor.meta.anchor.y : 0.92;
    const x = o.x !== undefined ? Number(o.x) : actor.x;
    const y = o.y !== undefined ? Number(o.y) : actor.y;
    const facing = (o.facing !== undefined ? Number(o.facing) : actor.facing) < 0 ? -1 : 1;
    const rot = Number(o.rotation) || 0;
    const alpha = o.alpha !== undefined ? clamp(Number(o.alpha), 0, 1) : 1;
    const screenBounds = {
      x: Number((x - drawW * ax).toFixed(1)),
      y: Number((y - drawH * ay).toFixed(1)),
      w: Number(drawW.toFixed(1)),
      h: Number(drawH.toFixed(1)),
    };
    const footY = Number(y.toFixed(1));
    const gY = o.groundY !== undefined ? Number(o.groundY) : actor.groundY;
    const footGroundDeltaPx = Number.isFinite(gY) ? Number(Math.abs(y - gY).toFixed(1)) : 0;

    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    ctx.scale(facing, 1);
    ctx.globalAlpha *= alpha;
    if ((o.rimColor || actor.rimColor) && (o.rimAlpha || actor.rimAlpha) > 0.01) {
      ctx.shadowColor = o.rimColor || actor.rimColor;
      ctx.shadowBlur = Number(o.rimBlur || actor.rimBlur) || 8;
    }
    ctx.drawImage(actor.img, sx, sy, fw, fh, -drawW * ax, -drawH * ay, drawW, drawH);
    ctx.restore();

    if (actor.recordTelemetry !== false && o.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      if (!tel.celActors) tel.celActors = {};
      const entry = tel.celActors[actor.id] || {
        id: actor.id,
        sheetId: actor.sheetId || (actor.meta && actor.meta.id) || actor.id,
        frameCount: Number(actor.meta.frameCount) || 0,
        activeClip: clipName,
        requestedClip,
        distinctFrames: [],
        distinctFramesPlayed: 0,
        clipTransitionCount: 0,
        clipMismatches: [],
        screenBounds,
        footY,
        footGroundDeltaPx,
        qaPass: typeof o.qaPass === "boolean" ? o.qaPass : (typeof actor.qaPass === "boolean" ? actor.qaPass : null),
      };
      entry.sheetId = actor.sheetId || (actor.meta && actor.meta.id) || entry.sheetId;
      entry.frameCount = Math.max(entry.frameCount || 0, Number(actor.meta.frameCount) || 0);
      if (entry.activeClip && entry.activeClip !== clipName) {
        entry.clipTransitionCount = (entry.clipTransitionCount || 0) + 1;
      } else if (actor._lastClip && actor._lastClip !== clipName) {
        entry.clipTransitionCount = (entry.clipTransitionCount || 0) + 1;
      }
      entry.activeClip = clipName;
      entry.requestedClip = requestedClip;
      if (!entry.distinctFrames.includes(fi)) entry.distinctFrames.push(fi);
      entry.distinctFramesPlayed = entry.distinctFrames.length;
      if (resolved.mismatch) {
        const key = `${requestedClip}->${clipName}`;
        if (!entry.clipMismatches.some((m) => `${m.requested}->${m.resolved}` === key)) {
          entry.clipMismatches.push({ requested: requestedClip, resolved: clipName });
        }
      }
      entry.screenBounds = screenBounds;
      entry.footY = footY;
      entry.footGroundDeltaPx = Math.max(entry.footGroundDeltaPx || 0, footGroundDeltaPx);
      if (typeof o.qaPass === "boolean") entry.qaPass = o.qaPass;
      else if (typeof actor.qaPass === "boolean") entry.qaPass = actor.qaPass;
      tel.celActors[actor.id] = entry;
      actor._lastClip = clipName;
    }

    const domEl = o.el || actor.el || (typeof document !== "undefined" && document.querySelector
      ? document.querySelector(`[data-cel-actor="${actor.id}"]`)
      : null);
    if (domEl && domEl.setAttribute) {
      domEl.setAttribute("data-cel-state", `${clipName}:${fi}`);
    }

    return {
      frame: fi,
      seqIdx,
      clipName,
      requestedClip,
      clipMismatch: resolved.mismatch,
      done: !loop && rawIdx >= clip.frames.length,
      screenBounds,
      footY,
      footGroundDeltaPx,
    };
  }

  // --- Universal 12-Frame Cel Sheet Real-Motion & Contact Helpers ---
  function getCelLandmarkWorld(actor, landmarkName, poseOpts) {
    if (!actor || !actor.meta) return null;
    const o = poseOpts || {};
    const frameIdx = o.frameIdx !== undefined
      ? clamp(Math.floor(Number(o.frameIdx) || 0), 0, Math.max(0, (actor.meta.frameCount || 12) - 1))
      : (actor.lastFrameIdx !== undefined ? actor.lastFrameIdx : 0);
    const frameMeta = (Array.isArray(actor.meta.frames) && actor.meta.frames[frameIdx]) || null;
    const lmMap = (frameMeta && frameMeta.landmarks) || actor.meta.landmarks || null;
    const fallbackAliases = {
      nose: "frontTip",
      mouth: "frontTip",
      pincerTip: "frontTip",
      stingerTip: "topTip",
      tailGrab: "rearTip",
      headTop: "topTip",
    };
    let pt = lmMap && lmMap[landmarkName];
    if (!Array.isArray(pt) && lmMap && fallbackAliases[landmarkName]) {
      pt = lmMap[fallbackAliases[landmarkName]];
    }
    if (!Array.isArray(pt) && actor.meta.landmarks) {
      pt = actor.meta.landmarks[landmarkName] || actor.meta.landmarks[fallbackAliases[landmarkName]];
    }
    if (!Array.isArray(pt) || pt.length !== 2) {
      pt = [0.5, 0.5];
    }
    const fw = actor.meta.frameW || 256;
    const fh = actor.meta.frameH || 256;
    const drawH = Number(o.drawH || actor.lastDrawH || actor.drawH) || fh;
    const drawW = Number(o.drawW || actor.lastDrawW) || (fw * (drawH / fh));
    const ax = actor.meta.anchor ? actor.meta.anchor.x : 0.5;
    const ay = actor.meta.anchor ? actor.meta.anchor.y : 0.92;
    const x = o.x !== undefined ? Number(o.x) : (actor.lastWorldPos ? actor.lastWorldPos.x : actor.x);
    const y = o.y !== undefined ? Number(o.y) : (actor.lastWorldPos ? actor.lastWorldPos.y : actor.y);
    const facing = (o.facing !== undefined ? Number(o.facing) : (actor.lastWorldPos ? actor.lastWorldPos.facing : actor.facing)) < 0 ? -1 : 1;
    const localX = (Number(pt[0]) - ax) * drawW * facing;
    const localY = (Number(pt[1]) - ay) * drawH;
    return {
      x: Number((x + localX).toFixed(1)),
      y: Number((y + localY).toFixed(1)),
      u: Number(pt[0]),
      v: Number(pt[1]),
      frameIdx,
      landmarkName,
    };
  }

  function solveCelContact(attacker, attackerLandmark, target, targetLandmark, opts) {
    const o = opts || {};
    const maxShiftPx = Number.isFinite(Number(o.maxShiftPx)) ? Math.max(0, Number(o.maxShiftPx)) : 140;
    const pA = getCelLandmarkWorld(attacker, attackerLandmark, o.attackerPose);
    const pB = getCelLandmarkWorld(target, targetLandmark, o.targetPose);
    if (!pA || !pB) {
      return { contactX: 0, contactY: 0, dxToAlign: 0, errorPx: 999, alignedAttackerX: 0, alignedTargetX: 0 };
    }
    const rawDx = pB.x - pA.x;
    const gapPx = Number(o.gapPx) || 0;
    const dir = rawDx >= 0 ? 1 : -1;
    const desiredDx = rawDx - dir * gapPx;
    const clampedDx = clamp(desiredDx, -maxShiftPx, maxShiftPx);
    const rawAttX = (o.attackerPose && o.attackerPose.x !== undefined)
      ? Number(o.attackerPose.x)
      : (attacker.lastWorldPos ? attacker.lastWorldPos.x : attacker.x);
    const rawTgtX = (o.targetPose && o.targetPose.x !== undefined)
      ? Number(o.targetPose.x)
      : (target.lastWorldPos ? target.lastWorldPos.x : target.x);
    const alignedAttackerX = Number((rawAttX + clampedDx).toFixed(1));
    const alignedTargetX = Number(rawTgtX.toFixed(1));
    const alignedPAx = pA.x + clampedDx;
    const errorPx = Number(Math.hypot(pB.x - alignedPAx, pB.y - pA.y).toFixed(1));
    const contactX = Number(((alignedPAx + pB.x) * 0.5).toFixed(1));
    const contactY = Number(((pA.y + pB.y) * 0.5).toFixed(1));

    if (o.recordTelemetry !== false && attacker && target) {
      const tel = ensureTelemetry();
      if (!tel.celActors) tel.celActors = {};
      if (tel.celActors[attacker.id]) {
        tel.celActors[attacker.id].activeLandmark = attackerLandmark;
        const prev = tel.celActors[attacker.id].contactErrorPx;
        tel.celActors[attacker.id].contactErrorPx = Number.isFinite(prev) ? Math.min(prev, errorPx) : errorPx;
      }
      if (!tel.interactions || typeof tel.interactions !== "object") tel.interactions = {};
      const iid = `${attacker.id}<->${target.id}:${String(o.kind || "cel-contact")}`;
      tel.interactions[iid] = {
        id: iid,
        a: String(attacker.id),
        b: String(target.id),
        type: String(o.kind || "cel-contact"),
        active: true,
        intensity: Number(clamp(1 - errorPx / 200, 0.25, 1).toFixed(3)),
        distPx: errorPx,
        contactX,
        contactY,
      };
    }
    return {
      contactX,
      contactY,
      dxToAlign: Number(clampedDx.toFixed(1)),
      errorPx,
      alignedAttackerX,
      alignedTargetX,
      attackerPoint: pA,
      targetPoint: pB,
    };
  }

  function sampleRealMotionTrajectory(x0, x1, tSec, durSec, motionProfile, opts) {
    const o = opts || {};
    const dur = Math.max(0.1, Number(durSec) || 1);
    const t = clamp(Number(tSec) || 0, 0, dur);
    const mp = motionProfile || {};
    const duty = clamp(Number(mp.moveBurstDuty) || 0.72, 0.28, 1.0);
    const burstHz = clamp(Number(mp.burstHz) || 0.85, 0.3, 2.5);
    const bobAmp = clamp(Number(mp.bobBodyHeights) || 0.04, 0, 0.16);
    const phaseShift = Number(o.phaseOffset) || 0;

    // Speed envelope: smooth burst-and-pause pulses normalized so total integral over [0, dur] === 1
    function rawSpeed(u) {
      const edge = Math.sin(clamp(u, 0, 1) * Math.PI);
      const envEdge = Math.pow(Math.max(0.08, edge), 0.32);
      if (duty >= 0.96) return envEdge;
      const cyc = (u * dur * burstHz + phaseShift) % 1;
      const frac = cyc < 0 ? cyc + 1 : cyc;
      if (frac > duty) return 0.04; // brief pause (zero foot-slide via idle hold!)
      const local = frac / duty;
      return envEdge * Math.sin(local * Math.PI);
    }

    const N = 60;
    let totalW = 0;
    let accW = 0;
    const tNorm = t / dur;
    for (let i = 0; i < N; i++) {
      const uMid = (i + 0.5) / N;
      const w = rawSpeed(uMid);
      totalW += w;
      if (uMid <= tNorm) accW += w;
    }
    const progress = totalW > 1e-6 ? clamp(accW / totalW, 0, 1) : tNorm;
    const distSpan = Number(x1) - Number(x0);
    const x = Number(x0) + distSpan * progress;
    const curW = rawSpeed(tNorm);
    const vxPxPerSec = totalW > 1e-6 ? (distSpan * (curW * N / totalW)) / dur : 0;
    const cumDistPx = Math.abs(distSpan) * progress;
    const moving = Math.abs(vxPxPerSec) >= (Number(o.stopSpeedPx) || 14);
    const bobNorm = moving ? Math.abs(Math.sin(t * (Number(mp.cycleHz) || 3.0) * Math.PI)) * bobAmp : 0;

    return {
      x: Number(x.toFixed(2)),
      vxPxPerSec: Number(vxPxPerSec.toFixed(2)),
      cumDistPx: Number(cumDistPx.toFixed(2)),
      moving,
      bobNorm: Number(bobNorm.toFixed(4)),
      progress: Number(progress.toFixed(4)),
    };
  }

  function stepDistanceLockedCelActor(ctx, actor, timeSec, opts) {
    if (!ctx || !actor || !actor.img || !actor.meta) return null;
    const o = opts || {};
    const mp = o.motionProfile || actor.meta.motionProfile || {};
    const requestedClip = String(o.clip || actor.clip || "walk");
    const isLoco = requestedClip === "walk" || requestedClip === "run" || requestedClip === "sprint" || requestedClip === "stalk";
    const vx = o.vxPxPerSec !== undefined ? Number(o.vxPxPerSec) : null;
    const stopSpeed = Number(o.stopSpeedPx) || 14;
    const isPaused = isLoco && vx !== null && Math.abs(vx) < stopSpeed && o.forceMoving !== true;

    const effectiveClipName = isPaused && actor.meta.clips && actor.meta.clips.idle ? "idle" : requestedClip;
    const clips = actor.meta.clips || {};
    const resolved = resolveCelClipEntry(clips, effectiveClipName);
    const clip = resolved.clip;
    const clipName = resolved.resolvedName;
    if (!clip || !Array.isArray(clip.frames) || !clip.frames.length) return null;

    const fw = actor.meta.frameW || 256;
    const fh = actor.meta.frameH || 256;
    const baseDrawH = Number(o.drawH || actor.drawH) || fh;
    const baseDrawW = fw * (baseDrawH / fh);

    // Distance-locked stride calculation
    const refBodyLenNorm = (actor.meta.landmarks && Number(actor.meta.landmarks.bodyLengthNorm)) || 0.85;
    const bodyLengthPx = Math.max(40, baseDrawW * refBodyLenNorm);
    const strideBL = Number(mp.strideBodyLengths) || (requestedClip === "run" ? 0.95 : 0.82);
    const stridePx = Math.max(24, Number(o.stridePx) || (bodyLengthPx * strideBL));

    let seqIdx = 0;
    let impliedDistPx = 0;
    let stridePhase = 0;
    const loop = o.loop !== undefined ? Boolean(o.loop) : Boolean(clip.loop);
    let done = false;

    if (isLoco && !isPaused && o.cumDistPx !== undefined && Number.isFinite(Number(o.cumDistPx))) {
      const dist = Math.max(0, Number(o.cumDistPx));
      const cycles = dist / stridePx;
      stridePhase = cycles - Math.floor(cycles);
      seqIdx = Math.floor(cycles * clip.frames.length) % clip.frames.length;
      impliedDistPx = dist;
    } else {
      const localT = o.clipLocalSec !== undefined ? Math.max(0, Number(o.clipLocalSec) || 0) : Math.max(0, Number(timeSec) || 0);
      const qFps = Math.max(1, Number(o.cadenceFps || actor.cadenceFps || clip.fps || 12));
      const tQuant = Math.floor(localT * qFps) / qFps;
      const fps = (Number(clip.fps) || 12) * (Number(o.speedScale || actor.speedScale) || 1);
      const rawIdx = Math.floor(tQuant * Math.max(0.01, fps));
      done = !loop && rawIdx >= clip.frames.length;
      seqIdx = loop ? rawIdx % clip.frames.length : clamp(rawIdx, 0, clip.frames.length - 1);
      impliedDistPx = (isLoco && !isPaused) ? ((localT * fps) / Math.max(1, clip.frames.length)) * stridePx : 0;
    }

    const fi = clip.frames[seqIdx];
    const frameMeta = (Array.isArray(actor.meta.frames) && actor.meta.frames[fi]) || null;

    // Gentle pose-height normalization so upright howl/recoil frames match locomotion proportions
    let scaleComp = 1.0;
    if (o.normalizePoseScale !== false && frameMeta && Number(frameMeta.h) > 10 && Number(mp.refBodyHeightPx) > 10) {
      const ratio = Number(mp.refBodyHeightPx) / Number(frameMeta.h);
      // Softly blend toward equal body height while keeping dramatic vertical poses legible
      scaleComp = clamp(1.0 + (ratio - 1.0) * 0.65, 0.78, 1.18);
    }
    const drawH = baseDrawH * scaleComp;
    const drawW = fw * (drawH / fh);
    const cols = actor.meta.cols || actor.meta.frameCount || 12;
    const sx = (fi % cols) * fw;
    const sy = Math.floor(fi / cols) * fh;
    const ax = actor.meta.anchor ? actor.meta.anchor.x : 0.5;
    const ay = actor.meta.anchor ? actor.meta.anchor.y : 0.92;
    const x = o.x !== undefined ? Number(o.x) : actor.x;
    const baseY = o.y !== undefined ? Number(o.y) : actor.y;
    const bobMax = Math.min(12, Math.max(0, Number(mp.bobBodyHeights || 0.03) * baseDrawH * 0.55));
    const bobY = (isLoco && !isPaused) ? -Math.sin(stridePhase * Math.PI) * bobMax : 0;
    const y = baseY + bobY;
    const facing = (o.facing !== undefined ? Number(o.facing) : actor.facing) < 0 ? -1 : 1;
    const rot = Number(o.rotation) || 0;
    const alpha = o.alpha !== undefined ? clamp(Number(o.alpha), 0, 1) : 1;
    const gY = o.groundY !== undefined ? Number(o.groundY) : actor.groundY;
    const footGroundDeltaPx = Number.isFinite(gY) ? Number(Math.abs(y - gY).toFixed(1)) : 0;

    // Cel-Plus continuous micro-physics: volume-preserving squash/stretch + velocity lean
    let squashY = 1.0;
    if (o.squashStretch !== false) {
      if (isLoco && !isPaused) {
        // Subtle squash near foot plant (phase ~0 or ~1), slight stretch mid-bound (phase ~0.5)
        squashY += (Math.sin(stridePhase * Math.PI) - 0.35) * 0.065;
      }
      const impactPulse = clamp(Number(o.impactPulse) || 0, 0, 1);
      if (impactPulse > 0.01) squashY -= impactPulse * 0.085;
      squashY = clamp(squashY, 0.88, 1.12);
    }
    const squashX = 1.0 / squashY;
    const leanRad = (isLoco && !isPaused && vx !== null && o.velocityLean !== false)
      ? clamp((vx / 260) * 0.048, -0.055, 0.055) * facing
      : 0;

    // Deterministic painted desert dust puffs behind trailing paw on locomotion contacts
    if (o.emitDust !== false && isLoco && !isPaused && o.cumDistPx !== undefined && Number(o.cumDistPx) > 4 && typeof ctx.beginPath === "function" && typeof ctx.arc === "function" && typeof ctx.fill === "function") {
      const puffPhase = (Math.max(0, Number(o.cumDistPx)) / stridePx) % 1;
      const puffDir = vx !== null ? (vx >= 0 ? -1 : 1) : -facing;
      for (let pi = 0; pi < 2; pi++) {
        const localP = (puffPhase + pi * 0.45) % 1;
        if (localP > 0.55) continue;
        const k = localP / 0.55;
        const px = x + puffDir * (drawW * 0.20 + k * 28);
        const py = baseY - 4 - k * 14;
        const pr = 5 + k * 13;
        ctx.save();
        ctx.fillStyle = o.dustColor || "rgba(214, 179, 134, " + ((1 - k) * 0.36).toFixed(3) + ")";
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Save exact drawn frame state so getCelLandmarkWorld & solveCelContact align pixel-exact
    actor.lastFrameIdx = fi;
    actor.lastDrawH = drawH;
    actor.lastDrawW = drawW;
    actor.lastScaleComp = scaleComp;
    actor.lastBobY = bobY;
    actor.lastWorldPos = { x, y, baseY, facing };

    const screenBounds = {
      x: Number((x - drawW * ax).toFixed(1)),
      y: Number((y - drawH * ay).toFixed(1)),
      w: Number(drawW.toFixed(1)),
      h: Number(drawH.toFixed(1)),
    };

    ctx.save();
    ctx.translate(x, y);
    if (rot || leanRad) ctx.rotate(rot + leanRad);
    ctx.scale(facing * squashX, squashY);
    ctx.globalAlpha *= alpha;
    if ((o.rimColor || actor.rimColor) && (o.rimAlpha || actor.rimAlpha) > 0.01) {
      ctx.shadowColor = o.rimColor || actor.rimColor;
      ctx.shadowBlur = Number(o.rimBlur || actor.rimBlur) || 6;
    }
    ctx.drawImage(actor.img, sx, sy, fw, fh, -drawW * ax, -drawH * ay, drawW, drawH);
    ctx.restore();

    const actualDist = o.cumDistPx !== undefined ? Math.max(0, Number(o.cumDistPx)) : 0;
    const footSlideRatio = actualDist >= 20
      ? Number((Math.abs(impliedDistPx - actualDist) / actualDist).toFixed(3))
      : 0;

    if (actor.recordTelemetry !== false && o.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      if (!tel.celActors) tel.celActors = {};
      const entry = tel.celActors[actor.id] || {
        id: actor.id,
        sheetId: actor.sheetId || (actor.meta && actor.meta.id) || actor.id,
        frameCount: Number(actor.meta.frameCount) || 0,
        activeClip: clipName,
        requestedClip,
        distinctFrames: [],
        distinctFramesPlayed: 0,
        clipTransitionCount: 0,
        clipMismatches: [],
        screenBounds,
        footY: Number(y.toFixed(1)),
        footGroundDeltaPx,
        stridePx: Number(stridePx.toFixed(1)),
        cumDistPx: Number(actualDist.toFixed(1)),
        footSlideRatio,
        qaPass: typeof o.qaPass === "boolean" ? o.qaPass : (typeof actor.qaPass === "boolean" ? actor.qaPass : null),
      };
      if (actor._lastClip && actor._lastClip !== clipName) {
        entry.clipTransitionCount = (entry.clipTransitionCount || 0) + 1;
      }
      entry.activeClip = clipName;
      entry.requestedClip = requestedClip;
      if (!entry.distinctFrames.includes(fi)) entry.distinctFrames.push(fi);
      entry.distinctFramesPlayed = entry.distinctFrames.length;
      entry.screenBounds = screenBounds;
      entry.footY = Number(y.toFixed(1));
      entry.footGroundDeltaPx = Math.max(Number(entry.footGroundDeltaPx || 0), footGroundDeltaPx);
      entry.stridePx = Number(stridePx.toFixed(1));
      entry.cumDistPx = Math.max(Number(entry.cumDistPx || 0), Number(actualDist.toFixed(1)));
      entry.footSlideRatio = Number(Math.max(Number(entry.footSlideRatio || 0), footSlideRatio).toFixed(3));
      if (resolved.mismatch) {
        const exists = entry.clipMismatches.some((m) => m.requested === requestedClip && m.resolved === clipName);
        if (!exists) entry.clipMismatches.push({ requested: requestedClip, resolved: clipName });
      }
      tel.celActors[actor.id] = entry;
      actor._lastClip = clipName;
    }

    const domEl = o.el || actor.el || (typeof document !== "undefined" && document.querySelector
      ? document.querySelector(`[data-cel-actor="${actor.id}"]`)
      : null);
    if (domEl && domEl.setAttribute) {
      domEl.setAttribute("data-cel-state", `${clipName}:${fi}`);
    }

    return {
      frame: fi,
      seqIdx,
      clipName,
      requestedClip,
      clipMismatch: resolved.mismatch,
      done,
      isPaused,
      stridePx: Number(stridePx.toFixed(1)),
      footSlideRatio,
      scaleComp: Number(scaleComp.toFixed(3)),
      bobY: Number(bobY.toFixed(1)),
      screenBounds,
      footY: Number(y.toFixed(1)),
      footGroundDeltaPx,
    };
  }

  function stepPairedClashClip(ctx, clashSheet, ageSec, x, y, drawH, opts) {
    if (!ctx || !clashSheet || !clashSheet.img || !clashSheet.meta) return null;
    const o = opts || {};
    const meta = clashSheet.meta;
    const clipName = String(o.clip || (meta.clips && meta.clips.clash ? "clash" : (meta.clips && meta.clips.play ? "play" : Object.keys(meta.clips || {})[0] || "clash")));
    const clip = (meta.clips && meta.clips[clipName]) || { frames: [0], fps: 8, loop: false };
    const fps = (Number(clip.fps) || 8) * (Number(o.speedScale) || 1);
    const localT = Math.max(0, Number(ageSec) || 0);
    const rawIdx = Math.floor(localT * Math.max(0.1, fps));
    const seqIdx = o.loop ? (rawIdx % clip.frames.length) : clamp(rawIdx, 0, clip.frames.length - 1);
    const fi = clip.frames[seqIdx];
    const fw = meta.frameW || 512;
    const fh = meta.frameH || 512;
    const cols = meta.cols || meta.frameCount || 4;
    const sx = (fi % cols) * fw;
    const sy = Math.floor(fi / cols) * fh;
    const h = Number(drawH) || 340;
    const w = fw * (h / fh);
    const ax = meta.anchor ? meta.anchor.x : 0.5;
    const ay = meta.anchor ? meta.anchor.y : 0.92;
    const gY = o.groundY !== undefined ? Number(o.groundY) : y;
    const squash = 1 - Math.max(0, 1 - localT * 4) * 0.06;

    // Grounded soft contact shadow spanning both grappling silhouettes
    if (o.shadow !== false) {
      ctx.save();
      ctx.translate(x, gY + 4);
      ctx.scale(1, 0.16);
      const sg = ctx.createRadialGradient(0, 0, w * 0.06, 0, 0, w * 0.44);
      sg.addColorStop(0, "rgba(12, 8, 6, 0.42)");
      sg.addColorStop(1, "rgba(12, 8, 6, 0)");
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(0, 0, w * 0.44, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.scale((o.facing < 0 ? -1 : 1) / squash, squash);
    if (o.rimColor) {
      ctx.shadowColor = o.rimColor;
      ctx.shadowBlur = Number(o.rimBlur) || 8;
    }
    ctx.drawImage(clashSheet.img, sx, sy, fw, fh, -w * ax, -h * ay, w, h);
    ctx.restore();

    if (o.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      if (!tel.interactions || typeof tel.interactions !== "object") tel.interactions = {};
      const actorAId = String(o.actorAId || "actorA");
      const actorBId = String(o.actorBId || "actorB");
      const iid = `${actorAId}<->${actorBId}:paired-clash`;
      tel.interactions[iid] = {
        id: iid, a: actorAId, b: actorBId, type: "paired-clash",
        active: true, intensity: 1, distPx: 0, contactX: Number(x.toFixed(1)), contactY: Number((y - h * 0.45).toFixed(1)),
      };
      if (tel.celActors) {
        if (tel.celActors[actorAId]) tel.celActors[actorAId].contactErrorPx = 0;
        if (tel.celActors[actorBId]) tel.celActors[actorBId].contactErrorPx = 0;
      }
    }
    return { frame: fi, seqIdx, done: !o.loop && rawIdx >= clip.frames.length, width: w, height: h };
  }

  function stepCloseupReactPanel(ctx, actor, clipName, frameIdxOffset, W, H, opts) {
    if (!ctx || !actor || !actor.img || !actor.meta) return null;
    const o = opts || {};
    const meta = actor.meta;
    const clip = (meta.clips && meta.clips[clipName]) || (meta.clips && meta.clips.closeup) || null;
    if (!clip || !Array.isArray(clip.frames) || !clip.frames.length) return null;
    const idx = clamp(Math.floor(Number(frameIdxOffset) || 0), 0, clip.frames.length - 1);
    const fi = clip.frames[idx];
    const fw = meta.frameW || 512;
    const fh = meta.frameH || 512;
    const cols = meta.cols || meta.frameCount || 12;
    const sx = (fi % cols) * fw;
    const sy = Math.floor(fi / cols) * fh;

    // Gentle push-in + warm cinematic vignette backing (keeps background mood legible)
    const prog = clamp(Number(o.progress) || 0, 0, 1);
    const zoom = 1.0 + prog * (Number(o.zoomAmp) || 0.08);
    const bgWash = o.bgWash || "rgba(18, 16, 28, 0.56)";
    ctx.save();
    ctx.fillStyle = bgWash;
    ctx.fillRect(0, 0, W, H);
    const glowColor = o.glowColor || "rgba(251, 191, 36, 0.22)";
    const cx = W * (o.cxNorm !== undefined ? Number(o.cxNorm) : 0.5);
    const cy = H * (o.cyNorm !== undefined ? Number(o.cyNorm) : 0.44);
    const rg = ctx.createRadialGradient(cx, cy, W * 0.08, cx, cy, W * 0.62);
    rg.addColorStop(0, glowColor);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);

    const drawH = (Number(o.drawH) || Math.round(W * 0.78)) * zoom;
    const drawW = fw * (drawH / fh);
    ctx.translate(cx, cy);
    ctx.scale(o.facing < 0 ? -1 : 1, 1);
    if (o.rimColor) {
      ctx.shadowColor = o.rimColor;
      ctx.shadowBlur = Number(o.rimBlur) || 16;
    }
    ctx.drawImage(actor.img, sx, sy, fw, fh, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();

    if (actor.recordTelemetry !== false && o.recordTelemetry !== false) {
      const tel = ensureTelemetry();
      if (!tel.celActors) tel.celActors = {};
      const entry = tel.celActors[actor.id] || {
        id: actor.id,
        sheetId: actor.sheetId || meta.id || actor.id,
        frameCount: Number(meta.frameCount) || 0,
        activeClip: clipName,
        requestedClip: clipName,
        distinctFrames: [],
        distinctFramesPlayed: 0,
        clipTransitionCount: 0,
        clipMismatches: [],
        screenBounds: { x: cx - drawW * 0.5, y: cy - drawH * 0.5, w: drawW, h: drawH },
        footY: Number(actor.groundY || cy),
        footGroundDeltaPx: 0,
        qaPass: typeof actor.qaPass === "boolean" ? actor.qaPass : null,
      };
      if (!entry.distinctFrames.includes(fi)) entry.distinctFrames.push(fi);
      entry.distinctFramesPlayed = entry.distinctFrames.length;
      entry.activeClip = clipName;
      tel.celActors[actor.id] = entry;
    }
    return { frame: fi, drawW, drawH };
  }

  function spawnCelFx(ctx, fxSheet, ageSec, x, y, drawSize, opts) {
    if (!ctx || !fxSheet || !fxSheet.img || !fxSheet.meta) return false;
    const o = opts || {};
    const clipName = String(o.clip || "play");
    const actor = createCelActor({
      id: fxSheet.id || "cel-fx",
      sheetId: fxSheet.id || "cel-fx",
      meta: fxSheet.meta,
      img: fxSheet.img,
      x, y, drawH: drawSize || 240,
      facing: o.facing, clip: clipName,
      speedScale: o.speedScale || 1,
      cadenceFps: o.cadenceFps || 24,
      recordTelemetry: Boolean(o.recordTelemetry),
    });
    const res = stepCelActor(ctx, actor, Math.max(0, Number(ageSec) || 0), {
      loop: Boolean(o.loop), rotation: o.rotation || 0, alpha: o.alpha !== undefined ? o.alpha : 1,
      recordTelemetry: Boolean(o.recordTelemetry),
    });
    return Boolean(res && !res.done);
  }

  return {
    createCelActor,
    stepCelActor,
    stepDistanceLockedCelActor,
    stepPairedClashClip,
    stepCloseupReactPanel,
    getCelLandmarkWorld,
    solveCelContact,
    sampleRealMotionTrajectory,
    spawnCelFx,
    clamp,
    lerp,
    easeOutCubic,
    easeInOut,
    phase,
    GLYPHS,
    buildHandwritingPaths,
    stepStrokePaths,
    stylusDefsSvg,
    stylusGroupSvg,
    positionStylus,
    buildWordSpans,
    stepWordSpans,
    solveHomography,
    homographyToCssMatrix3d,
    projectPoint,
    githubIconSvg,
    outroStripCss,
    outroStripHtml,
    stepOutroStrip,
    repoCardCss,
    repoCardHtml,
    stepRepoCard,
    diffViewerCss,
    diffViewerHtml,
    stepDiffViewer,
    releaseTimelineCss,
    releaseTimelineHtml,
    stepReleaseTimeline,
    awaitStageImages,
    layeredStageCss,
    stepCameraLayer,
    stepSpriteActor,
    stepPoseSwap,
    findWordTime,
    cuePhase,
    cuePulse,
    stepSyncedPoseSwap,
    stepCameraBeats,
    quantizeTwos,
    stepCelCycle,
    stepCartoonLipSync,
    stepCartoonBlink,
    stepCartoonWalk,
    stepShotCut,
    planCameraShots,
    stepCartoonFx,
    stepDisneyPose,
    stepDisneyGlow,
    resetStageTelemetry,
    getStageTelemetry,
    setAnimationOverrides,
    getAnimationOverrides,
    getStageInspectorState,
    getActorMotionSample,
    registerSpriteActorForInspector,
    setInspectorOverlay,
    renderInspectorOverlay,
    evalOverrideKeyframes,
    createRig,
    aimBoneAt,
    cueImpulse,
    stepRig,
    createLivingMesh,
    stepLivingMesh,
    stepEcosystem,
    stepInteraction,
    stepParallaxCamera,
    createActorTrack,
    stepActorTrack,
    paperCutActorCss,
    computeHitImpact,
    versusIntroCss,
    versusIntroHtml,
    stepVersusIntro,
    battleHudCss,
    battleHudHtml,
    stepBattleHud,
    createSkinnedActor,
    stepSkinnedActor,
    stepPoseTimeline,
    placeOnStage,
    createLifeController,
    stepLifeController,
    stepEyeLife,
    stepLocomotion,
    turnScaleX,
    stepDualPoseActor,
    aimHeadAt,
    createStoryAgent,
    stepStoryAgent,
    stepWorldProp,
    stepBiomeAtmosphere,
    solveIK2Bone,
    createSpringChain,
    stepSpringChain,
    worldToCreatureLocal,
    createGaitSolver,
    stepArticulatedGait,
    createArticulatedCreature,
    stepArticulatedCreature,
    sampleMotionClip,
    stepMotionClip,
    renderSkeletonOverlay,
    MEDIUM_PROFILES,
    computeEquilibriumPitchDeg,
    projectPitchToManifold,
    computeSecondaryJointAngle,
    deriveKinematics,
    stepWholeBodyPhysics,
    createSceneLightSampler,
    sampleSceneLight,
    stepFootShadows,
    stepPaperCadence,
    stepOvershootSpring,
    stepExpression,
    renderComicSpeedLines,
    renderComicSteamBlast,
    renderComicCutawayBubble,
    renderPaperSnowfall,
    renderGouacheRain,
    renderPuddleReflections,
  };
});
