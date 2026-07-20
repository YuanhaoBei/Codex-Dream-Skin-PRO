// Skin control UI (push model): runs once per page context. The injector pushes
// the full status snapshot to window.__dreamSkinStatus every watcher tick and
// after each one-way command, then calls window.__dreamSkinStatusUpdate(). The
// UI only reads that snapshot and sends commands; it never waits for a CDP
// evaluate reply, which avoids the timeout failures seen with a request model.
// Every DOM API is feature-detected so this never throws in a minimal context.
;(() => {
  if (typeof window !== "object" || !window) return;
  if (window.__DREAM_CONTROL_INSTALLED__) return;
  const doc = typeof document === "object" ? document : null;
  const ready = typeof MutationObserver === "function" && doc &&
    typeof doc.createElement === "function" &&
    typeof doc.getElementById === "function" &&
    typeof doc.addEventListener === "function" &&
    doc.documentElement && doc.body && typeof doc.body.appendChild === "function";
  window.__DREAM_CONTROL_INSTALLED__ = true;
  if (!ready) return;

  const BUTTON_ID = "codex-dream-skin-control";
  const PANEL_ID = "codex-dream-skin-panel";

  // Polling fallback keeps the panel in sync even if the push callback is lost
  // (e.g. during a reload window). Light enough at 1.5s.
  const POLL_MS = 1500;

  function sendCommand(action, payload) {
    try {
      window.__dreamSkinRequest(JSON.stringify({ action: action, payload: payload || null }));
      return true;
    } catch (e) {
      return false;
    }
  }

  function el(tag, className) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  let panel = null;
  let panelOpen = false;
  let boundDocClick = false;
  let busy = false;

  // New actions are feature-detected so a minimal page context (e.g. the test
  // fixture) never throws when prompt / confirm / FileReader are absent.
  const hasFileReader = typeof window.FileReader !== "undefined";
  let fileInput = null;
 let saveFormOpen = false;
  // "restore" is destructive, so it gates behind an in-app confirm strip
  // that expands below the action row. window.confirm() is unavailable in
  // Electron, so we cannot rely on the native dialog.
let pendingDanger = null;
let rain = null;
let rainDensity = 1.0;
let snow = null;
let snowDensity = 1.0;
// Active weather effect is mutually exclusive: "rain" | "snow" | null. The
// density slider always drives whichever one is active, so the UI never has
// to explain which effect a value applies to.
let activeEffect = null;

// Sidebar-only blur: when on, the global wallpaper stays sharp and a clipped
// wallpaper clone blurs only behind the sidebar. The shared blur slider still
// drives --dream-art-blur for the clone's intensity.
let sidebarBlurOn = false;
let sidebarBlurEl = null;
let sidebarBlurObs = null;
// Width of the soft alpha fade at the sidebar's right edge, in CSS pixels.
const SIDEBAR_BLUR_FEATHER = 32;

// Rain easter egg: 3 taps on the rain pill within 500ms opens a melancholy
// little note. Re-triggerable; each note closes itself on outside click.
const EGG_WINDOW_MS = 500;
const EGG_TAPS = 3;
let eggTaps = [];
let eggCooldownUntil = 0;
function openRainEgg() {
  if (Date.now() < eggCooldownUntil) return;
  // One note at a time.
  const existing = doc.getElementById("dream-rain-egg");
  if (existing) existing.parentNode.removeChild(existing);
  const veil = el("div", "dream-egg-veil");
  veil.id = "dream-rain-egg";
  const card = el("div", "dream-egg-card");
  const line1 = el("div", "dream-egg-line1");
  line1.textContent = "\u4e0b\u96e8\u5929\u4e86\u600e\u4e48\u529e \u6211\u597d\u60f3\u4f60";
  const line2 = el("div", "dream-egg-line2");
  line2.textContent = "GXY \u6211\u4eec\u8fd8\u80fd\u518d\u804a\u4e00\u6b21\u5929\u5417";
  card.appendChild(line1);
  card.appendChild(line2);
  veil.appendChild(card);
  doc.body.appendChild(veil);
  // Force a reflow so the fade-in transition runs.
  void veil.offsetWidth;
  veil.classList.add("dream-egg-show");
  // Close on clicking outside the card; the card itself ignores clicks.
  veil.addEventListener("click", function (event) {
    if (event.target === veil) closeRainEgg();
  });
  eggCooldownUntil = Date.now() + 600;
}
function closeRainEgg() {
  const veil = doc.getElementById("dream-rain-egg");
  if (!veil) return;
  veil.classList.remove("dream-egg-show");
  setTimeout(function () { if (veil.parentNode) veil.parentNode.removeChild(veil); }, 240);
}

  function setBusy(value, label) {
   busy = Boolean(value);
   if (panelOpen) renderPanelState(label);
 }
  // Live background blur: the slider writes --dream-art-blur straight onto
  // the root element. No command is sent to the injector; the three art layers
  // reference this variable and update immediately. Value is not persisted.
  function setArtBlur(px) {
    const value = Math.max(0, Math.min(40, Number(px) || 0));
    const root = doc.documentElement;
    if (!root) return;
    if (value > 0) root.style.setProperty("--dream-art-blur", value + "px");
    else root.style.removeProperty("--dream-art-blur");
    const label = panel && panel.querySelector("[data-dream-blur-value]");
   if (label) label.textContent = String(value);
 }
 // Toggles sidebar-only blur. The shared slider still writes --dream-art-blur;
 // CSS routes it to the clipped clone (sidebar mode) or body::before (full
 // screen). A ResizeObserver keeps the clip rect pinned to the live sidebar.
 function setSidebarBlur(on) {
   sidebarBlurOn = Boolean(on);
   const root = doc.documentElement;
   if (!root) return;
   root.classList.toggle("dream-sidebar-blur-on", sidebarBlurOn);
   ensureSidebarBlurEl();
   if (sidebarBlurOn) { updateSidebarBlurRect(); startSidebarBlurWatch(); }
   else { stopSidebarBlurWatch(); }
   syncSidebarBlurToggle();
 }
 // Lazily creates the clone element so it only exists when needed.
 function ensureSidebarBlurEl() {
   if (sidebarBlurEl && sidebarBlurEl.parentNode) return sidebarBlurEl;
   sidebarBlurEl = el("div", "dream-sidebar-blur");
   sidebarBlurEl.setAttribute("aria-hidden", "true");
   if (doc.body) doc.body.appendChild(sidebarBlurEl);
   return sidebarBlurEl;
 }
// Pins the clone's clip-path to the sidebar's current bounding rect. Called on
// toggle, sidebar resize, and window resize.
function updateSidebarBlurRect() {
  if (!sidebarBlurEl) return;
  const sb = doc.querySelector("aside.app-shell-left-panel");
  // When off, clear both clip and mask so nothing leaks through.
  if (!sb || !sidebarBlurOn) {
    sidebarBlurEl.style.clipPath = "inset(0 0 0 100%)";
    sidebarBlurEl.style.maskImage = "none";
    sidebarBlurEl.style.webkitMaskImage = "none";
    return;
  }
  const r = sb.getBoundingClientRect();
  if (!r || (r.width === 0 && r.height === 0)) {
    sidebarBlurEl.style.clipPath = "inset(0 0 0 100%)";
    sidebarBlurEl.style.maskImage = "none";
    sidebarBlurEl.style.webkitMaskImage = "none";
    return;
  }
  const vw = doc.documentElement.clientWidth || window.innerWidth || 0;
  const vh = doc.documentElement.clientHeight || window.innerHeight || 0;
  const top = Math.max(0, Math.round(r.top));
  // Extend the clip rightward by the feather width so the mask has room to
  // fade out; without this, clip-path cuts hard at the sidebar edge and the
  // gradient would be invisible beyond it.
  const right = Math.max(0, Math.round(vw - (r.right + SIDEBAR_BLUR_FEATHER)));
  const bottom = Math.max(0, Math.round(vh - r.bottom));
  const left = Math.max(0, Math.round(r.left));
  sidebarBlurEl.style.clipPath = "inset(" + top + "px " + right + "px " + bottom + "px " + left + "px)";
  // Mask the extended band: fully opaque across the sidebar, then a smooth
  // alpha fade over the feather width at the right edge so the blur melts
  // into the sharp wallpaper instead of cutting off.
  const hardStop = Math.round(r.right);
  const fadeEnd = Math.round(r.right + SIDEBAR_BLUR_FEATHER);
  const mask = "linear-gradient(to right, #000 0, #000 " + hardStop + "px, transparent " + fadeEnd + "px)";
  sidebarBlurEl.style.maskImage = mask;
  sidebarBlurEl.style.webkitMaskImage = mask;
}
 function startSidebarBlurWatch() {
   if (sidebarBlurObs) return;
   const sb = doc.querySelector("aside.app-shell-left-panel");
   if (!sb) return;
   window.addEventListener("resize", updateSidebarBlurRect);
   if (typeof window.ResizeObserver !== "function") {
     sidebarBlurObs = { disconnect: function () {} };
     return;
   }
   sidebarBlurObs = new window.ResizeObserver(updateSidebarBlurRect);
   sidebarBlurObs.observe(sb);
 }
 function stopSidebarBlurWatch() {
   if (sidebarBlurObs) { try { sidebarBlurObs.disconnect(); } catch (e) {} sidebarBlurObs = null; }
   window.removeEventListener("resize", updateSidebarBlurRect);
 }
 function syncSidebarBlurToggle() {
   const toggle = panel && panel.querySelector("[data-dream-sidebar-blur]");
   if (toggle) toggle.dataset.on = sidebarBlurOn ? "1" : "0";
 }
 // Self-contained rainfall overlay. A full-window canvas sits above the
 // wallpaper layers but below the native UI / control button. Three depth
 // planes with parallax plus a per-drop motion-blur gradient make it read as
 // real rain; the animation loop pauses when the tab is hidden.
 function createRainEffect() {
    const cvs = doc.createElement("canvas");
    cvs.className = "dream-rain-canvas";
    let ctx = null;
    let drops = [[], [], []]; // per-layer drop buckets
    let raf = 0;
    let running = false;
  let W = 0, H = 0, DPR = 1;
  let lastT = 0;
  let density = 1.0; // live multiplier applied to each layer's base drop count
  let sprites = null; // [canvas,canvas,canvas], one per layer, rebuilt on DPR change
  let spriteGeo = null; // [{w,h},...] css sizes matching each sprite
  // Three depth planes: near drops are long, fast and opaque; far ones are
  // short, slow and faint. The spread between layers gives rain its depth.
  const LAYERS = [
    { n: 30, lenMin: 16, lenMax: 30, spdMin: 9.5, spdMax: 14, alpha: 0.50, w: 1.4 },
      { n: 38, lenMin: 10, lenMax: 20, spdMin: 6,   spdMax: 9,  alpha: 0.34, w: 1.1 },
      { n: 48, lenMin: 6,  lenMax: 12, spdMin: 3.5, spdMax: 6,  alpha: 0.20, w: 0.8 }
    ];
    const TILT = 0.16; // radians off vertical; real rain rarely falls straight
    const sinT = Math.sin(TILT), cosT = Math.cos(TILT);
    function rand(a, b) { return a + Math.random() * (b - a); }
    function makeDrop(L) {
      return {
        x: rand(-W * 0.12, W * 1.12),
        y: rand(-H, H),
        len: rand(L.lenMin, L.lenMax),
        spd: rand(L.spdMin, L.spdMax)
      };
    }
    // Pre-render one vertical white rounded sliver per layer at the current
    // DPR with alpha baked in. Drops are drawn by blitting these sprites, which
    // avoids every per-frame gradient/path/stroke cost; drawImage is a GPU-side
    // bitmap copy and far cheaper than stroking N line segments.
    function buildSprites() {
      sprites = [];
      spriteGeo = [];
      for (let li = 0; li < LAYERS.length; li++) {
        const L = LAYERS[li];
        // Pad by 1px on every side so the round caps stay inside the bitmap.
        const cssW = L.w + 2;
        const cssH = L.lenMax + 2;
        const spr = doc.createElement("canvas");
        spr.width = Math.max(2, Math.ceil(cssW * DPR));
        spr.height = Math.max(2, Math.ceil(cssH * DPR));
        const sctx = spr.getContext("2d");
        if (sctx) {
          sctx.scale(DPR, DPR);
          sctx.globalAlpha = L.alpha;
          sctx.strokeStyle = "rgba(255,255,255,1)";
          sctx.lineCap = "round";
          sctx.lineWidth = L.w;
          sctx.beginPath();
          sctx.moveTo(cssW / 2, 1);
          sctx.lineTo(cssW / 2, 1 + L.lenMax);
          sctx.stroke();
        }
        sprites.push(spr);
        spriteGeo.push({ w: cssW, h: cssH });
      }
    }
    function resize() {
      if (!ctx) return;
      const newDPR = Math.min(window.devicePixelRatio || 1, 1.5);
      const dprChanged = newDPR !== DPR;
      DPR = newDPR;
      W = window.innerWidth;
      H = window.innerHeight;
      cvs.width = Math.max(1, Math.round(W * DPR));
      cvs.height = Math.max(1, Math.round(H * DPR));
      cvs.style.width = W + "px";
      cvs.style.height = H + "px";
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      if (!sprites || dprChanged) buildSprites();
      repopulate();
    }
    function repopulate() {
      drops = [[], [], []];
      for (let li = 0; li < LAYERS.length; li++) {
        const L = LAYERS[li];
        const bucket = drops[li];
        const count = Math.round(L.n * density);
        for (let i = 0; i < count; i++) bucket.push(makeDrop(L));
      }
    }
    function setDensity(f) {
      density = Math.max(0.2, Math.min(4, Number(f) || 1));
      if (W > 0) repopulate();
    }
    // Frame rate cap: the rain is continuous motion that looks smooth well
    // below the display refresh rate, and compositing the rain layer gets
    // expensive when Codex renders a heavy conversation. Skipping redraws
    // under this interval keeps the compositor load down while RAF keeps
    // running (so visibility/pause handling stays correct).
    const MIN_FRAME_MS = 1000 / 30;
    function frame(t) {
      if (!running) return;
      if (lastT && t - lastT < MIN_FRAME_MS) {
        raf = requestAnimationFrame(frame);
        return;
      }
      // Fixed-step physics: motion advances by a constant per drawn frame
      // instead of the real frame interval. The 30fps cap does not divide a
      // 60Hz display evenly, so the real dt alternates ~2.0 / ~3.0 and the
      // rain visibly speeds up and slows down. A constant step decouples the
      // look of the rain from compositor/RAF jitter entirely.
      const STEP = 2.0;
      lastT = t;
      ctx.clearRect(0, 0, W, H);
      if (!sprites) {
        raf = requestAnimationFrame(frame);
        return;
      }
      // Per-frame rotation matrix coefficients (depend only on DPR + fixed
      // tilt), so each drop costs one setTransform + one drawImage. The sprite
      // is a max-length vertical sliver anchored at the drop head; the tilt is
      // folded into the transform and the sprite is scaled to this drop's len.
      const a = DPR * cosT;
      const b = -DPR * sinT;
      const c = DPR * sinT;
      const d = DPR * cosT;
      for (let li = 0; li < LAYERS.length; li++) {
        const bucket = drops[li];
        const spr = sprites[li];
        const geo = spriteGeo[li];
        if (!bucket.length || !spr) continue;
        const halfW = geo.w / 2;
        for (let i = 0; i < bucket.length; i++) {
          const drop = bucket[i];
          drop.y += drop.spd * STEP;
          drop.x += drop.spd * STEP * (sinT / cosT);
          if (drop.y - drop.len > H) {
            drop.x = rand(-W * 0.12, W * 1.12);
            drop.y = -drop.len - rand(0, H * 0.35);
          }
          // Head at (drop.x, drop.y); sprite extends upward along the tilt.
         ctx.setTransform(a, b, c, d, drop.x * DPR, drop.y * DPR);
         ctx.drawImage(spr, -halfW, -(drop.len + 2), geo.w, drop.len + 2);
       }
     }
     ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
     raf = requestAnimationFrame(frame);
   }
   function onVis() {
     if (doc.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; lastT = 0; }
     else if (running) { lastT = 0; raf = requestAnimationFrame(frame); }
   }
   function enable() {
     if (!ctx) { ctx = cvs.getContext("2d"); if (!ctx) return; }
     if (running) return;
     running = true;
     lastT = 0;
     resize();
      if (!cvs.parentNode) doc.body.appendChild(cvs);
     window.addEventListener("resize", resize);
      doc.addEventListener("visibilitychange", onVis);
      raf = requestAnimationFrame(frame);
    }
    function disable() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener("resize", resize);
      doc.removeEventListener("visibilitychange", onVis);
      if (cvs.parentNode) cvs.parentNode.removeChild(cvs);
      if (ctx) ctx.clearRect(0, 0, W, H);
    }
    return { enable: enable, disable: disable, setDensity: setDensity };
  }
  // Snow effect: soft white flakes across three depth planes, drifting on a
  // slow sine so they float instead of falling straight. Same push/pause/
  // DPR contract as the rain; flakes are pre-rendered round sprites (one per
  // layer with alpha baked in) so each frame is just drawImage blits.
  function createSnowEffect() {
    const cvs = doc.createElement("canvas");
    cvs.className = "dream-rain-canvas";
    let ctx = null;
    let drops = [];
    let raf = 0;
    let running = false;
    let W = 0, H = 0, DPR = 1;
    let lastT = 0;
    let density = 1.0;
    let sprites = null;
    let spriteR = []; // css radius per layer sprite, filled by buildSprites
    let spriteCss = []; // css half-size (r + pad) per layer, for drawImage sizing
    // Four depth planes. The first three are the bulk of the snowfall; the
    // fourth is a handful of big slow flakes for the occasional large flake
    // drifting past, kept sparse on purpose.
    const LAYERS = [
      { n: 42, r: 2.2, spdMin: 0.40, spdMax: 0.70, alpha: 0.80, driftMin: 8,  driftMax: 14 },
      { n: 58, r: 1.6, spdMin: 0.60, spdMax: 0.95, alpha: 0.55, driftMin: 6,  driftMax: 10 },
      { n: 78, r: 1.1, spdMin: 0.80, spdMax: 1.25, alpha: 0.35, driftMin: 4,  driftMax: 7 },
      { n: 4,  r: 5.5, spdMin: 0.22, spdMax: 0.40, alpha: 0.92, driftMin: 12, driftMax: 20, crystal: true }
    ];
    const DRIFT_FREQ = 0.0016; // radians per ms; ~4s lateral period
    function rand(a, b) { return a + Math.random() * (b - a); }
    function makeFlake(L) {
      return {
        baseX: rand(-W * 0.05, W * 1.05),
        y: rand(-H, H),
        spd: rand(L.spdMin, L.spdMax),
        phase: rand(0, Math.PI * 2),
        amp: rand(L.driftMin, L.driftMax)
      };
    }
    // A single soft round flake per layer: solid white core fading to
    // transparent, with the layer alpha baked in. drawImage blits it 1:1, so
    // there is no runtime scaling.
    function buildSprites() {
      sprites = [];
      spriteCss = [];
      for (let li = 0; li < LAYERS.length; li++) {
        const L = LAYERS[li];
        const r = L.r;
        spriteR[li] = r;
        // Crystals need more padding so the diagonal branch tips stay inside.
        const pad = L.crystal ? Math.ceil(r * 0.4) + 2 : 2;
        const css = r + pad;
        spriteCss[li] = css;
        const spr = doc.createElement("canvas");
        spr.width = Math.max(2, Math.ceil(css * 2 * DPR));
        spr.height = Math.max(2, Math.ceil(css * 2 * DPR));
        const sctx = spr.getContext("2d");
        if (sctx) {
          sctx.scale(DPR, DPR);
          if (L.crystal) {
            // Six-fold snow crystal: six radial arms at 60deg spacing, each
            // with a pair of side branches near the midpoint. Drawn with a
            // round-capped white stroke so it reads as a delicate ❄ at the
            // size big flakes drift past at.
            sctx.translate(css, css);
            sctx.strokeStyle = "rgba(255,255,255," + L.alpha + ")";
            sctx.lineWidth = Math.max(0.8, r * 0.18);
            sctx.lineCap = "round";
            sctx.lineJoin = "round";
            const branchAt = r * 0.45;
            const branchLen = r * 0.38;
            for (let a = 0; a < 6; a++) {
              const ang = (a * Math.PI) / 3;
              const ex = Math.cos(ang) * r;
              const ey = Math.sin(ang) * r;
              sctx.beginPath();
              sctx.moveTo(0, 0);
              sctx.lineTo(ex, ey);
              // Two side branches off the main arm, mirrored +/- 45deg.
              const bx = Math.cos(ang) * branchAt;
              const by = Math.sin(ang) * branchAt;
              const b1 = ang + Math.PI / 4;
              const b2 = ang - Math.PI / 4;
              sctx.moveTo(bx, by);
              sctx.lineTo(bx + Math.cos(b1) * branchLen, by + Math.sin(b1) * branchLen);
              sctx.moveTo(bx, by);
              sctx.lineTo(bx + Math.cos(b2) * branchLen, by + Math.sin(b2) * branchLen);
              sctx.stroke();
            }
            // Soft bright core so the center reads as a glow rather than a gap.
            const cg = sctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.5);
            cg.addColorStop(0, "rgba(255,255,255," + L.alpha + ")");
            cg.addColorStop(1, "rgba(255,255,255,0)");
            sctx.fillStyle = cg;
            sctx.beginPath();
            sctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
            sctx.fill();
          } else {
            const g = sctx.createRadialGradient(css, css, 0, css, css, r);
            g.addColorStop(0, "rgba(255,255,255," + L.alpha + ")");
            g.addColorStop(0.6, "rgba(255,255,255," + (L.alpha * 0.6) + ")");
            g.addColorStop(1, "rgba(255,255,255,0)");
            sctx.fillStyle = g;
            sctx.beginPath();
            sctx.arc(css, css, r, 0, Math.PI * 2);
            sctx.fill();
          }
        }
        sprites.push(spr);
      }
    }
    function resize() {
      if (!ctx) return;
      const newDPR = Math.min(window.devicePixelRatio || 1, 1.5);
      const dprChanged = newDPR !== DPR;
     DPR = newDPR;
      W = window.innerWidth;
      H = window.innerHeight;
      cvs.width = Math.max(1, Math.round(W * DPR));
     cvs.height = Math.max(1, Math.round(H * DPR));
     cvs.style.width = W + "px";
     cvs.style.height = H + "px";
     ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      if (!sprites || dprChanged) buildSprites();
      repopulate();
    }
    function repopulate() {
      drops = [];
      for (let li = 0; li < LAYERS.length; li++) drops.push([]);
      for (let li = 0; li < LAYERS.length; li++) {
        const bucket = drops[li];
        const count = Math.round(LAYERS[li].n * density);
        for (let i = 0; i < count; i++) bucket.push(makeFlake(LAYERS[li]));
      }
    }
    function setDensity(f) {
      density = Math.max(0.2, Math.min(4, Number(f) || 1));
      if (W > 0) repopulate();
    }
    const MIN_FRAME_MS = 1000 / 30;
    function frame(t) {
      if (!running) return;
      if (lastT && t - lastT < MIN_FRAME_MS) {
        raf = requestAnimationFrame(frame);
        return;
      }
      // Fixed-step physics (see rain frame for rationale): a constant per-frame
      // step keeps flake motion and drift rhythm perfectly even regardless of
      // RAF/compositor jitter.
      const STEP = 2.0;
      lastT = t;
      ctx.clearRect(0, 0, W, H);
      if (!sprites) {
        raf = requestAnimationFrame(frame);
        return;
      }
      for (let li = 0; li < LAYERS.length; li++) {
        const bucket = drops[li];
        const spr = sprites[li];
        if (!bucket.length || !spr) continue;
        const r = spriteR[li];
        const css = spriteCss[li];
        const sz = css * 2;
        const off = css;
        for (let i = 0; i < bucket.length; i++) {
          const f = bucket[i];
          f.y += f.spd * STEP;
          f.phase += DRIFT_FREQ * STEP * 16.67;
          if (f.y - r > H) {
            f.baseX = rand(-W * 0.05, W * 1.05);
            f.y = -r - rand(0, H * 0.25);
            f.phase = rand(0, Math.PI * 2);
          }
          const x = f.baseX + Math.sin(f.phase) * f.amp;
          ctx.drawImage(spr, x - off, f.y - off, sz, sz);
        }
      }
      raf = requestAnimationFrame(frame);
    }
    function onVis() {
      if (doc.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; lastT = 0; }
      else if (running) { lastT = 0; raf = requestAnimationFrame(frame); }
    }
    function enable() {
      if (!ctx) { ctx = cvs.getContext("2d"); if (!ctx) return; }
      if (running) return;
      running = true;
      lastT = 0;
      resize();
      if (!cvs.parentNode) doc.body.appendChild(cvs);
      window.addEventListener("resize", resize);
      doc.addEventListener("visibilitychange", onVis);
      raf = requestAnimationFrame(frame);
    }
    function disable() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener("resize", resize);
      doc.removeEventListener("visibilitychange", onVis);
      if (cvs.parentNode) cvs.parentNode.removeChild(cvs);
      if (ctx) ctx.clearRect(0, 0, W, H);
    }
    return { enable: enable, disable: disable, setDensity: setDensity };
  }
// Effect instances only own themselves; toggle/slider DOM is synced below so
// the two effects stay mutually exclusive and the shared slider always drives
// whichever one is active.
function setRainEnabled(on) {
  if (on && !rain) rain = createRainEffect();
  if (on) { rain.enable(); rain.setDensity(rainDensity); }
  else if (rain) rain.disable();
}
function setSnowEnabled(on) {
  if (on && !snow) snow = createSnowEffect();
  if (on) { snow.enable(); snow.setDensity(snowDensity); }
  else if (snow) snow.disable();
}
// Single entry point for the two pills. effect is "rain" | "snow" | null;
// turning one on always turns the other off.
function setWeather(effect) {
  setRainEnabled(effect === "rain");
  setSnowEnabled(effect === "snow");
  activeEffect = effect;
  syncWeatherToggles();
  syncSliderEnabled();
}
// Shared density slider: routes to whichever effect is active and keeps the
// label/percentage in sync. When nothing is active the value is clamped but
// stored so re-enabling picks up where it left off.
function setEffectDensity(value) {
  const v = Math.max(0.2, Math.min(4, Number(value) || 1));
  if (activeEffect === "rain") { rainDensity = v; if (rain) rain.setDensity(v); }
  else if (activeEffect === "snow") { snowDensity = v; if (snow) snow.setDensity(v); }
  const label = panel && panel.querySelector("[data-dream-rain-value]");
  if (label) label.textContent = Math.round(v * 100) + "%";
}
function syncWeatherToggles() {
  const rainToggle = panel && panel.querySelector("[data-dream-rain]");
  const snowToggle = panel && panel.querySelector("[data-dream-snow]");
  if (rainToggle) rainToggle.dataset.on = activeEffect === "rain" ? "1" : "0";
  if (snowToggle) snowToggle.dataset.on = activeEffect === "snow" ? "1" : "0";
}
function syncSliderEnabled() {
  const slider = panel && panel.querySelector("[data-dream-rain-density]");
  const label = panel && panel.querySelector("[data-dream-rain-label]");
  if (slider) slider.disabled = activeEffect === null;
  if (label) label.textContent = activeEffect === "snow" ? "\u96ea\u91cf" : "\u96e8\u91cf";
}
function closePanel() {
    panelOpen = false;
    if (panel) panel.classList.remove("dream-panel-open");
    // Clear any pending file picker so reopening starts from a clean state.
    if (fileInput) { try { fileInput.value = ""; } catch (e) {} }
    if (saveFormOpen) closeSaveForm();
    if (pendingDanger) closeDangerConfirm();
  }

  function getSnapshot() {
    return window.__dreamSkinStatus || null;
  }

  function renderPanelState(busyLabel) {
    if (!panel) return;
    const status = panel.querySelector("[data-dream-status]");
    const list = panel.querySelector("[data-dream-themes]");
    const pauseBtn = panel.querySelector("[data-dream-pause]");
    const importBtn = panel.querySelector("[data-dream-import]");
    const saveBtn = panel.querySelector("[data-dream-save]");
    const restoreBtn = panel.querySelector("[data-dream-restore]");
    const snap = getSnapshot();
    if (!snap || !snap.ok) {
      status.textContent = snap && snap.error ? snap.error : "\u7b49\u5f85\u76ae\u80a4\u5c31\u7eea\u2026";
      list.innerHTML = "";
      if (pauseBtn) { pauseBtn.disabled = true; pauseBtn.textContent = "\u76ae\u80a4"; }
      if (importBtn) importBtn.disabled = true;
      if (saveBtn) saveBtn.disabled = true;
      // Restore stays available even before status arrives: the injector is
      // running as long as the button is visible.
      if (restoreBtn) restoreBtn.disabled = busy;
      return;
    }
    const paused = Boolean(snap.paused);
    const name = (snap.activeTheme && (snap.activeTheme.name || snap.activeTheme.id)) || "\u672a\u547d\u540d";
    status.textContent = (paused ? "\u5df2\u6682\u505c" : "\u8fd0\u884c\u4e2d") + " \u00b7 " + name;
    const busyText = busyLabel || "\u5904\u7406\u4e2d\u2026";
    if (pauseBtn) {
      pauseBtn.disabled = busy;
      pauseBtn.textContent = busy ? busyText : (paused ? "\u7ee7\u7eed\u76ae\u80a4" : "\u6682\u505c\u76ae\u80a4");
      pauseBtn.dataset.paused = String(paused);
    }
    if (importBtn) {
      importBtn.disabled = busy || !hasFileReader;
      importBtn.textContent = busy ? busyText : "\u66f4\u6362\u80cc\u666f\u56fe";
    }
    if (saveBtn) {
      saveBtn.disabled = busy;
      saveBtn.textContent = busy ? busyText : "\u4fdd\u5b58\u5f53\u524d\u80cc\u666f";
    }
    if (restoreBtn) {
      restoreBtn.disabled = busy;
      restoreBtn.textContent = busy ? busyText : "\u5b8c\u5168\u6062\u590d Codex";
    }
    const themes = snap.themes || [];
    list.innerHTML = "";
    if (!themes.length) {
      const empty = el("div", "dream-panel-empty");
      empty.textContent = "\u6682\u65e0\u5df2\u4fdd\u5b58\u80cc\u666f";
      list.appendChild(empty);
      return;
    }
    themes.forEach(function (theme) {
      const item = el("button", "dream-theme-item");
      item.type = "button";
      item.textContent = theme.name || theme.id || "\u672a\u547d\u540d";
      if (theme.id === (snap.activeTheme && snap.activeTheme.id)) item.classList.add("dream-theme-active");
      item.disabled = busy;
      item.addEventListener("click", function () {
        if (busy) return;
        busy = true;
        item.classList.add("dream-theme-applying");
        renderPanelState();
        sendCommand("apply", { path: theme.path });
        // Optimistically close; the next push confirms the new active theme.
        setTimeout(function () {
          busy = false;
          item.classList.remove("dream-theme-applying");
          closePanel();
        }, 600);
      });
      list.appendChild(item);
    });
  }

  // Read a user-selected image into a base64 data URL and ship it to the
  // injector as an "import" command. The injector re-validates size and
  // dimensions before PowerShell ever touches the file.
  function startImport() {
    if (busy || !hasFileReader || !fileInput) return;
    try { fileInput.click(); } catch (e) { /* some sandboxes block pickers */ }
  }

  function onFilePicked() {
    if (!fileInput || !fileInput.files || !fileInput.files.length) return;
    const file = fileInput.files[0];
    // Clear immediately so re-selecting the same file fires change again.
    try { fileInput.value = ""; } catch (e) {}
    const reader = new FileReader();
    reader.onload = function () {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) { setBusy(false); return; }
      sendCommand("import", { dataUrl: dataUrl, filename: file.name || "import" });
      // Hold the busy state briefly; the next status push clears it, but a
      // floor keeps the button labelled while PowerShell runs.
      setTimeout(function () { setBusy(false); }, 2500);
    };
    reader.onerror = function () { setBusy(false); };
    setBusy(true, "\u5bfc\u5165\u4e2d\u2026");
    reader.readAsDataURL(file);
  }

  // The save form expands inline where the import/save action row sat, so the
  // user names the theme without leaving the panel. window.prompt() is
  // unavailable in Electron, so an in-app field is the only reliable input.
  function openSaveForm() {
    if (busy || !panel) return;
    const form = panel.querySelector("[data-dream-save-form]");
    const actions = panel.querySelector("[data-dream-actions]");
    const input = panel.querySelector("[data-dream-save-input]");
    const confirmBtn = panel.querySelector("[data-dream-save-confirm]");
    if (!form || !input || !confirmBtn) return;
    saveFormOpen = true;
    if (actions) actions.setAttribute("hidden", "");
    form.removeAttribute("hidden");
    input.value = "";
    confirmBtn.disabled = true;
    try { input.focus(); } catch (e) {}
  }

  function closeSaveForm() {
    saveFormOpen = false;
    if (!panel) return;
    const form = panel.querySelector("[data-dream-save-form]");
    const actions = panel.querySelector("[data-dream-actions]");
    const input = panel.querySelector("[data-dream-save-input]");
    if (form) form.setAttribute("hidden", "");
    if (actions) actions.removeAttribute("hidden");
    if (input) { try { input.value = ""; } catch (e) {} }
  }

  function confirmSave() {
    if (busy || !panel) return;
    const input = panel.querySelector("[data-dream-save-input]");
    if (!input) return;
    const name = String(input.value || "").trim();
    if (!name || name.length > 80) return;
    closeSaveForm();
    sendCommand("save", { name: name });
    setBusy(true, "\u4fdd\u5b58\u4e2d\u2026");
    setTimeout(function () { setBusy(false); }, 2000);
  }

  // The restore action shares one confirm strip. Clicking the action button
  // expands the strip with a tailored warning; the user must click again to
  // actually fire the command. This is the in-app replacement for
  // window.confirm(), which Electron disables.
  const DANGER_MESSAGES = {
    restore: "\u786e\u8ba4\u5b8c\u5168\u6062\u590d\uff1f\u8fd9\u4f1a\u5173\u95ed Codex \u5e76\u5378\u8f7d\u76ae\u80a4\u3002",
  };
  const DANGER_BUSY_LABEL = {
    restore: "\u6062\u590d\u4e2d\u2026",
  };

  function startRestore() {
    if (busy) return;
    openDangerConfirm("restore");
  }

  function openDangerConfirm(kind) {
    if (busy || !panel) return;
    const strip = panel.querySelector("[data-dream-danger]");
    const message = panel.querySelector("[data-dream-danger-msg]");
    const confirmBtn = panel.querySelector("[data-dream-danger-confirm]");
    if (!strip || !message || !confirmBtn) return;
    pendingDanger = kind;
    message.textContent = DANGER_MESSAGES[kind] || "";
    confirmBtn.dataset.kind = kind;
    confirmBtn.textContent = "\u5b8c\u5168\u6062\u590d";
    strip.removeAttribute("hidden");
  }

  function closeDangerConfirm() {
    pendingDanger = null;
    if (!panel) return;
    const strip = panel.querySelector("[data-dream-danger]");
    if (strip) strip.setAttribute("hidden", "");
  }

  function confirmDanger() {
    if (busy || !panel || !pendingDanger) return;
    const kind = pendingDanger;
    closeDangerConfirm();
    sendCommand(kind, null);
    setBusy(true, DANGER_BUSY_LABEL[kind] || "\u5904\u7406\u4e2d\u2026");
  }

  function togglePanel(button) {
    if (!panel) return;
    panelOpen = !panelOpen;
   if (panelOpen) {
     const rect = button.getBoundingClientRect();
      // Button sits bottom-right; open the panel upward and aligned to the
      // button's right edge so it stays on-screen.
      panel.style.right = (window.innerWidth - rect.right) + "px";
      panel.style.bottom = (window.innerHeight - rect.top + 8) + "px";
     panel.classList.add("dream-panel-open");
     sendCommand("refresh", null);
     renderPanelState();
    } else {
      panel.classList.remove("dream-panel-open");
    }
  }

  function ensureControl() {
    if (!doc.body) return;
    let button = doc.getElementById(BUTTON_ID);
    if (!button) {
      button = el("button", "dream-control-button");
      button.id = BUTTON_ID;
      button.type = "button";
      button.title = "Dream Skin";
      button.setAttribute("aria-label", "Dream Skin");
      button.innerHTML =
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="13.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="10.5" r="2.5"/>' +
        '<circle cx="8.5" cy="7.5" r="2.5"/><circle cx="6.5" cy="12.5" r="2.5"/>' +
        '<path d="M12 22a10 10 0 1 1 0-20 7 7 0 0 1 7 7c0 2-1 3-3 3h-1.5a1.5 1.5 0 0 0 0 3 1.5 1.5 0 0 1-1.5 1.5z"/></svg>';
      button.addEventListener("click", function (event) {
        event.stopPropagation();
        togglePanel(button);
      });
      doc.body.appendChild(button);
    }
    if (!panel) {
      // Build into a temp first; commit to `panel` only on full success so a
      // partial setup never leaves a detached half-built element behind (which
      // would silently break click-to-open).
      const tempPanel = el("div", "dream-control-panel");
      try {
        tempPanel.id = PANEL_ID;
        tempPanel.innerHTML =
          '<div class="dream-panel-head">' +
          '<span data-dream-status>Dream Skin</span>' +
          '<button type="button" class="dream-panel-close" data-dream-close aria-label="\u5173\u95ed">\u00d7</button>' +
          '</div>' +
          '<button type="button" class="dream-panel-action" data-dream-pause>\u76ae\u80a4</button>' +
          '<div class="dream-pill-row">' +
            '<button type="button" class="dream-pill" data-dream-sidebar-blur data-on="0"><span class="dream-pill-dot"></span><span class="dream-pill-text">\u4fa7\u8fb9\u680f\u6a21\u7cca</span></button>' +
          '</div>' +
          '<div class="dream-blur-row">' +
          '<span class="dream-blur-label">\u80cc\u666f\u6a21\u7cca</span>' +
          '<span class="dream-blur-value" data-dream-blur-value>0</span>' +
         '<input type="range" class="dream-blur-slider" data-dream-blur min="0" max="40" step="0.5" value="0">' +
       '</div>' +
       '<div class="dream-pill-row">' +
          '<button type="button" class="dream-pill" data-dream-rain data-on="0"><span class="dream-pill-dot"></span><span class="dream-pill-text">\u4e0b\u96e8</span></button>' +
          '<button type="button" class="dream-pill" data-dream-snow data-on="0"><span class="dream-pill-dot"></span><span class="dream-pill-text">\u4e0b\u96ea</span></button>' +
       '</div>' +
       '<div class="dream-blur-row">' +
        '<span class="dream-blur-label" data-dream-rain-label>\u96e8\u91cf</span>' +
       '<span class="dream-blur-value" data-dream-rain-value>100%</span>' +
        '<input type="range" class="dream-blur-slider" data-dream-rain-density min="0.2" max="4" step="0.1" value="1">' +
        '</div>' +
       '<div class="dream-panel-actions" data-dream-actions>' +
          '<button type="button" class="dream-panel-action dream-panel-action-sub" data-dream-import title="\u8bf7\u9009\u62e9 png / jpg / webp \u56fe\u7247">\u66f4\u6362\u80cc\u666f\u56fe</button>' +
          '<button type="button" class="dream-panel-action dream-panel-action-sub" data-dream-save>\u4fdd\u5b58\u5f53\u524d\u80cc\u666f</button>' +
          '</div>' +
          '<div class="dream-save-form" data-dream-save-form hidden>' +
          '<input type="text" class="dream-save-input" data-dream-save-input maxlength="80" placeholder="\u8f93\u5165\u4e3b\u9898\u540d\u79f0">' +
          '<div class="dream-save-row">' +
          '<button type="button" class="dream-save-cancel" data-dream-save-cancel>\u53d6\u6d88</button>' +
          '<button type="button" class="dream-save-confirm" data-dream-save-confirm disabled>\u4fdd\u5b58</button>' +
          '</div>' +
          '</div>' +
          '<div class="dream-panel-section">\u5df2\u4fdd\u5b58\u80cc\u666f</div>' +
          '<div class="dream-theme-list" data-dream-themes></div>' +
          '<button type="button" class="dream-panel-action dream-panel-restore" data-dream-restore>\u5b8c\u5168\u6062\u590d Codex</button>' +
          '<div class="dream-danger-confirm" data-dream-danger hidden>' +
          '<div class="dream-danger-msg" data-dream-danger-msg></div>' +
          '<div class="dream-danger-row">' +
          '<button type="button" class="dream-danger-cancel" data-dream-danger-cancel>\u53d6\u6d88</button>' +
          '<button type="button" class="dream-danger-confirm" data-dream-danger-confirm>\u786e\u8ba4</button>' +
          '</div>' +
          '</div>' +
          '<input type="file" class="dream-panel-file" data-dream-file accept="image/png,image/jpeg,image/webp">';
        tempPanel.querySelector("[data-dream-close]").addEventListener("click", closePanel);
        tempPanel.querySelector("[data-dream-pause]").addEventListener("click", function () {
          if (busy) return;
          const target = panel.querySelector("[data-dream-pause]");
          const wantPause = target.dataset.paused !== "true";
          setBusy(true, "\u5904\u7406\u4e2d\u2026");
          sendCommand(wantPause ? "pause" : "resume", null);
          setTimeout(function () { setBusy(false); }, 800);
        });
        const importBtn = tempPanel.querySelector("[data-dream-import]");
        if (importBtn) importBtn.addEventListener("click", startImport);
        const saveBtn = tempPanel.querySelector("[data-dream-save]");
        if (saveBtn) saveBtn.addEventListener("click", openSaveForm);
        const saveConfirmBtn = tempPanel.querySelector("[data-dream-save-confirm]");
        const saveCancelBtn = tempPanel.querySelector("[data-dream-save-cancel]");
        const saveInput = tempPanel.querySelector("[data-dream-save-input]");
        if (saveConfirmBtn) saveConfirmBtn.addEventListener("click", confirmSave);
        if (saveCancelBtn) saveCancelBtn.addEventListener("click", closeSaveForm);
        if (saveInput) {
          saveInput.addEventListener("input", function () {
            const v = String(saveInput.value || "").trim();
            if (saveConfirmBtn) saveConfirmBtn.disabled = !v || v.length > 80;
          });
          saveInput.addEventListener("keydown", function (event) {
            if (event.key === "Enter") { event.preventDefault(); confirmSave(); }
            else if (event.key === "Escape") { event.preventDefault(); closeSaveForm(); }
          });
        }
        const restoreBtn = tempPanel.querySelector("[data-dream-restore]");
        if (restoreBtn) restoreBtn.addEventListener("click", startRestore);
        const dangerConfirmBtn = tempPanel.querySelector("[data-dream-danger-confirm]");
        const dangerCancelBtn = tempPanel.querySelector("[data-dream-danger-cancel]");
        if (dangerConfirmBtn) dangerConfirmBtn.addEventListener("click", confirmDanger);
        if (dangerCancelBtn) dangerCancelBtn.addEventListener("click", closeDangerConfirm);
        fileInput = tempPanel.querySelector("[data-dream-file]");
        if (fileInput) fileInput.addEventListener("change", onFilePicked);
        const blurSlider = tempPanel.querySelector("[data-dream-blur]");
       if (blurSlider) {
        blurSlider.addEventListener("input", function () { setArtBlur(blurSlider.value); });
      }
      const sidebarBlurToggle = tempPanel.querySelector("[data-dream-sidebar-blur]");
      if (sidebarBlurToggle) {
        sidebarBlurToggle.addEventListener("click", function () { setSidebarBlur(!sidebarBlurOn); });
      }
      // Pills are mutually exclusive toggles: tapping the active one turns it
     // off; tapping the other swaps to it. setWeather syncs both pills plus
     // the slider's enabled/label state.
    const rainToggle = tempPanel.querySelector("[data-dream-rain]");
    if (rainToggle) {
      rainToggle.addEventListener("click", function () {
        setWeather(activeEffect === "rain" ? null : "rain");
        // Easter-egg tap counter: keep only taps inside the window, and pop
        // the note when the threshold is reached. The normal toggle above
        // always runs, so this never blocks the on/off behavior.
        const now = Date.now();
        eggTaps = eggTaps.filter(function (t) { return now - t < EGG_WINDOW_MS; });
        eggTaps.push(now);
        if (eggTaps.length >= EGG_TAPS) {
          eggTaps = [];
          openRainEgg();
        }
      });
    }
     const snowToggle = tempPanel.querySelector("[data-dream-snow]");
     if (snowToggle) {
       snowToggle.addEventListener("click", function () {
         setWeather(activeEffect === "snow" ? null : "snow");
       });
     }
      const rainDensitySlider = tempPanel.querySelector("[data-dream-rain-density]");
      if (rainDensitySlider) {
        rainDensitySlider.addEventListener("input", function () { setEffectDensity(rainDensitySlider.value); });
      }
      // Initial disabled state matches activeEffect === null.
      syncSliderEnabled();
     doc.body.appendChild(tempPanel);
        panel = tempPanel;
        if (!boundDocClick) {
          boundDocClick = true;
          doc.addEventListener("click", function (event) {
            if (!panelOpen) return;
            if (panel.contains(event.target)) return;
            if (button.contains(event.target)) return;
            closePanel();
          });
        }
      } catch (buildError) {
        try { tempPanel.remove(); } catch (removeError) {}
        panel = null;
        fileInput = null;
      }
    }
  }

  // Called by the injector right after it writes a fresh snapshot. Wrapped so a
  // missing function at first load cannot throw.
  window.__dreamSkinStatusUpdate = function () {
    if (panelOpen) renderPanelState();
  };

  const controlObserver = new MutationObserver(ensureControl);
  controlObserver.observe(doc.documentElement, { childList: true, subtree: true });
  setInterval(function () { if (panelOpen) renderPanelState(); }, POLL_MS);
  window.__DREAM_CONTROL_STATE__ = { observer: controlObserver };
  ensureControl();
})();
((cssText, artDataUrl, rawConfig) => {
  const STATE_KEY = "__CODEX_DREAM_SKIN_STATE__";
  const STYLE_ID = "codex-dream-skin-style";
  const CHROME_ID = "codex-dream-skin-chrome";
  const ROOT_CLASSES = [
    "codex-dream-skin",
    "dream-theme-light",
    "dream-theme-dark",
    "dream-art-wide",
    "dream-art-standard",
    "dream-focus-left",
    "dream-focus-center",
    "dream-focus-right",
    "dream-safe-left",
    "dream-safe-center",
    "dream-safe-right",
    "dream-safe-none",
    "dream-task-ambient",
    "dream-task-banner",
    "dream-task-off",
    "dream-sidebar-blur-on",
  ];
  const ROOT_PROPERTIES = [
    "--dream-art",
    "--dream-art-position",
    "--dream-focus-x",
    "--dream-focus-y",
    "--dream-accent",
    "--dream-accent-ink",
    "--dream-image-luma",
  ];
  const HOME_UTILITY_CLASS = "dream-home-utility";
  const installToken = {};
  let samplingNativeShell = false;
  let observer = null;
  window.__CODEX_DREAM_SKIN_DISABLED__ = false;

  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, Number(value)));
  const luminance = (red, green, blue) => {
    const linear = [red, green, blue].map((value) => {
      const channel = value / 255;
      return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
  };
  const defaultProfile = {
    appearance: "dark",
    accent: [108, 131, 142],
    focusX: .5,
    focusY: .5,
    aspect: 1.6,
    luma: .32,
    safeArea: "center",
  };

  const normalizeConfig = (value) => {
    const config = value && typeof value === "object" ? value : {};
    const art = config.art && typeof config.art === "object" ? config.art : {};
    const hasNumber = (candidate) =>
      (typeof candidate === "number" || (typeof candidate === "string" && candidate.trim() !== "")) &&
      Number.isFinite(Number(candidate));
    const requestedAccent = typeof config?.palette?.accent === "string"
      ? config.palette.accent.trim()
      : "";
    const safeAccent = /^(?:#[\da-f]{3,8}|(?:rgb|hsl|oklch|oklab)\([^;{}]{1,96}\))$/i.test(requestedAccent)
      ? requestedAccent
      : null;
    const appearance = ["auto", "light", "dark"].includes(config.appearance)
      ? config.appearance
      : "auto";
    const safeArea = ["auto", "left", "right", "center", "none"].includes(art.safeArea)
      ? art.safeArea
      : "auto";
    const taskMode = ["auto", "ambient", "banner", "off"].includes(art.taskMode)
      ? art.taskMode
      : "auto";
    const metadataRatio = Number(config?.artMetadata?.ratio);
    return {
      appearance,
      safeArea,
      taskMode,
      focusX: hasNumber(art.focusX) ? clamp(art.focusX) : null,
      focusY: hasNumber(art.focusY) ? clamp(art.focusY) : null,
      accent: safeAccent,
      initialAspect: Number.isFinite(metadataRatio) && metadataRatio > 0 ? metadataRatio : null,
    };
  };

  const previous = window[STATE_KEY];
  if (previous?.observer) previous.observer.disconnect();
  if (previous?.timer) clearInterval(previous.timer);
  if (previous?.scheduler?.timeout) clearTimeout(previous.scheduler.timeout);
  if (previous?.artUrl) URL.revokeObjectURL(previous.artUrl);
  const artUrl = (() => {
    const comma = artDataUrl.indexOf(",");
    const binary = atob(artDataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const mime = /^data:([^;,]+)/.exec(artDataUrl)?.[1] || "image/png";
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  })();
  const config = normalizeConfig(rawConfig);
  let profile = {
    ...defaultProfile,
    aspect: config.initialAspect ?? defaultProfile.aspect,
  };
  const existingStyle = document.getElementById(STYLE_ID);
  if (existingStyle) {
    existingStyle.textContent = cssText;
    existingStyle.dataset.dreamVersion = "3";
  }

  const analyzeArt = () => new Promise((resolve) => {
    if (typeof Image !== "function") {
      resolve(defaultProfile);
      return;
    }
    const image = new Image();
    image.onload = () => {
      try {
        const width = 48;
        const height = Math.max(12, Math.round(width * image.naturalHeight / image.naturalWidth));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext?.("2d", { willReadFrequently: true });
        if (!context) throw new Error("Canvas is unavailable");
        context.drawImage(image, 0, 0, width, height);
        const pixels = context.getImageData(0, 0, width, height).data;
        let count = 0;
        let totalRed = 0;
        let totalGreen = 0;
        let totalBlue = 0;
        let totalBrightness = 0;
        const samples = [];
        const sampleMap = new Array(width * height);
        for (let offset = 0; offset < pixels.length; offset += 4) {
          if (pixels[offset + 3] < 96) continue;
          const red = pixels[offset];
          const green = pixels[offset + 1];
          const blue = pixels[offset + 2];
          const light = (.2126 * red + .7152 * green + .0722 * blue) / 255;
          const sample = { red, green, blue, light, index: offset / 4 };
          samples.push(sample);
          sampleMap[sample.index] = sample;
          totalRed += red;
          totalGreen += green;
          totalBlue += blue;
          totalBrightness += light;
          count += 1;
        }
        if (!count) throw new Error("Image contains no opaque pixels");
        const average = [totalRed / count, totalGreen / count, totalBlue / count];
        const averageBrightness = totalBrightness / count;
        const information = (start, end) => {
          let total = 0;
          let totalSquared = 0;
          let edges = 0;
          let edgeCount = 0;
          let sampleCount = 0;
          for (let y = 0; y < height; y += 1) {
            for (let x = start; x < end; x += 1) {
              const sample = sampleMap[y * width + x];
              if (!sample) continue;
              total += sample.light;
              totalSquared += sample.light * sample.light;
              sampleCount += 1;
              const previousSample = x > start ? sampleMap[y * width + x - 1] : null;
              const above = y > 0 ? sampleMap[(y - 1) * width + x] : null;
              if (previousSample) { edges += Math.abs(sample.light - previousSample.light); edgeCount += 1; }
              if (above) { edges += Math.abs(sample.light - above.light); edgeCount += 1; }
            }
          }
          const mean = sampleCount ? total / sampleCount : 0;
          const variance = sampleCount ? Math.max(0, totalSquared / sampleCount - mean * mean) : 1;
          return Math.sqrt(variance) * .58 + (edgeCount ? edges / edgeCount : 1) * .42;
        };
        const zoneWidth = Math.max(1, Math.floor(width * .38));
        const leftInformation = information(0, zoneWidth);
        const rightInformation = information(width - zoneWidth, width);
        let safeArea = "center";
        if (leftInformation < rightInformation * .86) safeArea = "left";
        else if (rightInformation < leftInformation * .86) safeArea = "right";
        let focusWeight = 0;
        let focusX = 0;
        let focusY = 0;
        let accentWeight = 0;
        let accent = [0, 0, 0];
        for (const sample of samples) {
          const x = sample.index % width;
          const y = Math.floor(sample.index / width);
          const difference = Math.sqrt(
            (sample.red - average[0]) ** 2 +
            (sample.green - average[1]) ** 2 +
            (sample.blue - average[2]) ** 2,
          ) / 441.7;
          const saliency = .03 + difference ** 1.35;
          focusX += (x / Math.max(1, width - 1)) * saliency;
          focusY += (y / Math.max(1, height - 1)) * saliency;
          focusWeight += saliency;
          const max = Math.max(sample.red, sample.green, sample.blue);
          const min = Math.min(sample.red, sample.green, sample.blue);
          const saturation = max ? (max - min) / max : 0;
          const usableLight = 1 - Math.min(1, Math.abs(sample.light - .46) / .54);
          const weight = saturation ** 2 * (.15 + usableLight);
          accent[0] += sample.red * weight;
          accent[1] += sample.green * weight;
          accent[2] += sample.blue * weight;
          accentWeight += weight;
        }
        const resolvedAccent = accentWeight > 1
          ? accent.map((channel) => Math.round(channel / accentWeight))
          : average.map((channel) => Math.round(channel));
        let resolvedFocusX = clamp(focusX / focusWeight);
        if (safeArea === "left") resolvedFocusX = Math.max(.64, resolvedFocusX);
        if (safeArea === "right") resolvedFocusX = Math.min(.36, resolvedFocusX);
        resolve({
          appearance: averageBrightness >= .58 ? "light" : "dark",
          accent: resolvedAccent,
          focusX: resolvedFocusX,
          focusY: clamp(focusY / focusWeight),
          aspect: image.naturalWidth / Math.max(1, image.naturalHeight),
          luma: clamp(averageBrightness),
          safeArea,
        });
      } catch {
        resolve(defaultProfile);
      }
    };
    image.onerror = () => resolve(defaultProfile);
    image.src = artUrl;
  });

  const detectShellAppearance = () => {
    const root = document.documentElement;
    const body = document.body;
    const classes = `${root?.className || ""} ${body?.className || ""}`
      .toLowerCase()
      .replace(/\bdream-theme-(?:dark|light)\b/g, "");
    if (/\b(dark|electron-dark|theme-dark|appearance-dark)\b/.test(classes)) return "dark";
    if (/\b(light|electron-light|theme-light|appearance-light)\b/.test(classes)) return "light";

    const dataTheme = (
      root?.getAttribute?.("data-theme") ||
      root?.getAttribute?.("data-appearance") ||
      root?.getAttribute?.("data-color-mode") ||
      body?.getAttribute?.("data-theme") ||
      body?.getAttribute?.("data-appearance") ||
      ""
    ).toLowerCase();
    if (dataTheme.includes("dark")) return "dark";
    if (dataTheme.includes("light")) return "light";

    try {
      const hadSkin = root?.classList?.contains?.("codex-dream-skin");
      const savedSkinClasses = hadSkin
        ? ROOT_CLASSES.filter((className) => root.classList.contains(className))
        : [];
      samplingNativeShell = true;
      if (hadSkin) root.classList.remove(...ROOT_CLASSES);
      try {
        const colorScheme = getComputedStyle(root).colorScheme || "";
        if (colorScheme.includes("dark") && !colorScheme.includes("light")) return "dark";
        if (colorScheme.includes("light") && !colorScheme.includes("dark")) return "light";
      } finally {
        if (hadSkin) root.classList.add(...savedSkinClasses);
        observer?.takeRecords?.();
        samplingNativeShell = false;
      }
    } catch {
      samplingNativeShell = false;
    }
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch {}
    return "light";
  };

  const clearSkinDom = () => {
    const root = document.documentElement;
    root?.classList.remove(...ROOT_CLASSES);
    for (const property of ROOT_PROPERTIES) root?.style.removeProperty(property);
    document.querySelectorAll(".dream-home").forEach((node) => node.classList.remove("dream-home"));
    document.querySelectorAll(".dream-task").forEach((node) => node.classList.remove("dream-task"));
    document.querySelectorAll(".dream-home-shell").forEach((node) => node.classList.remove("dream-home-shell"));
    document.querySelectorAll(`.${HOME_UTILITY_CLASS}`).forEach((node) => node.classList.remove(HOME_UTILITY_CLASS));
    document.getElementById(STYLE_ID)?.remove();
    document.getElementById(CHROME_ID)?.remove();
    document.querySelector(".dream-sidebar-blur")?.remove();
  };

  const applyProfile = (root) => {
    const focusX = config.focusX ?? profile.focusX;
    const focusY = config.focusY ?? profile.focusY;
    const appearance = config.appearance === "auto" ? detectShellAppearance() : config.appearance;
    const focus = focusX < .4 ? "left" : focusX > .6 ? "right" : "center";
    const safeArea = config.safeArea === "auto" ? (profile.safeArea ||
      (focus === "left" ? "right" : focus === "right" ? "left" : "center")) : config.safeArea;
    const taskMode = config.taskMode === "auto"
      ? profile.aspect >= 2.25 ? "banner" : "ambient"
      : config.taskMode;
    const accent = config.accent || `rgb(${profile.accent.join(" ")})`;
    const accentInk = luminance(...profile.accent) > .42 ? "rgb(26 24 28)" : "rgb(250 248 251)";
    root.classList.toggle("dream-theme-light", appearance === "light");
    root.classList.toggle("dream-theme-dark", appearance === "dark");
    root.classList.toggle("dream-art-wide", profile.aspect >= 1.75);
    root.classList.toggle("dream-art-standard", profile.aspect < 1.75);
    for (const value of ["left", "center", "right"]) {
      root.classList.toggle(`dream-focus-${value}`, focus === value);
    }
    for (const value of ["left", "center", "right", "none"]) {
      root.classList.toggle(`dream-safe-${value}`, safeArea === value);
    }
    for (const value of ["ambient", "banner", "off"]) {
      root.classList.toggle(`dream-task-${value}`, taskMode === value);
    }
    root.style.setProperty("--dream-art", `url("${artUrl}")`);
    root.style.setProperty("--dream-art-position", `${Math.round(focusX * 100)}% ${Math.round(focusY * 100)}%`);
    root.style.setProperty("--dream-focus-x", String(focusX));
    root.style.setProperty("--dream-focus-y", String(focusY));
    root.style.setProperty("--dream-accent", accent);
    root.style.setProperty("--dream-accent-ink", accentInk);
    root.style.setProperty("--dream-image-luma", profile.luma.toFixed(3));
  };

  const ensure = () => {
    if (window.__CODEX_DREAM_SKIN_DISABLED__) return;
    const root = document.documentElement;
    if (!root || !document.body) return;

    const shellMain = document.querySelector("main.main-surface");
    const shellSidebar = document.querySelector("aside.app-shell-left-panel");
    if (!shellMain || !shellSidebar) {
      clearSkinDom();
      return;
    }

    root.classList.add("codex-dream-skin");
    applyProfile(root);

    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || root).appendChild(style);
    }
    if (style.dataset.dreamVersion !== "3") {
      style.textContent = cssText;
      style.dataset.dreamVersion = "3";
    }

    const home = document.querySelector('[role="main"]:has([data-testid="home-icon"])');
    for (const candidate of document.querySelectorAll('[role="main"]')) {
      candidate.classList.toggle("dream-home", candidate === home);
      candidate.classList.toggle("dream-task", candidate !== home);
    }
    const utilityBars = new Set(home ? home.querySelectorAll('[class*="_homeUtilityBar_"]') : []);
    for (const candidate of document.querySelectorAll(`.${HOME_UTILITY_CLASS}`)) {
      if (!utilityBars.has(candidate)) candidate.classList.remove(HOME_UTILITY_CLASS);
    }
    for (const candidate of utilityBars) candidate.classList.add(HOME_UTILITY_CLASS);
    shellMain.classList.toggle("dream-home-shell", Boolean(home));

    let chrome = document.getElementById(CHROME_ID);
    if (!chrome || chrome.parentElement !== document.body) {
      chrome?.remove();
      chrome = document.createElement("div");
      chrome.id = CHROME_ID;
      chrome.setAttribute("aria-hidden", "true");
      document.body.appendChild(chrome);
    }
    chrome.classList.toggle("dream-home-shell", Boolean(home));
  };

  const cleanup = () => {
    const state = window[STATE_KEY];
    if (state?.installToken !== installToken) return false;
    window.__CODEX_DREAM_SKIN_DISABLED__ = true;
    clearSkinDom();
    state?.observer?.disconnect();
    if (state?.timer) clearInterval(state.timer);
    if (state?.scheduler?.timeout) clearTimeout(state.scheduler.timeout);
    if (state?.artUrl) URL.revokeObjectURL(state.artUrl);
    delete window[STATE_KEY];
    return true;
  };

  const scheduler = { timeout: null };
  const scheduleEnsure = () => {
    if (scheduler.timeout) clearTimeout(scheduler.timeout);
    scheduler.timeout = setTimeout(() => {
      scheduler.timeout = null;
      ensure();
    }, 180);
  };
  observer = new MutationObserver(() => {
    if (samplingNativeShell) return;
    scheduleEnsure();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "data-theme", "data-appearance", "data-color-mode"],
  });
  const timer = setInterval(ensure, 5000);
  window[STATE_KEY] = {
    ensure, cleanup, observer, timer, scheduler, artUrl, profile, config, installToken, version: "1.2.0",
  };
  ensure();
  analyzeArt().then((result) => {
    const state = window[STATE_KEY];
    if (state?.installToken !== installToken || window.__CODEX_DREAM_SKIN_DISABLED__) return;
    profile = result;
    state.profile = result;
    ensure();
  });
  return { installed: true, version: "1.2.0", adaptive: true };
})(__DREAM_CSS_JSON__, __DREAM_ART_JSON__, __DREAM_THEME_JSON__)
