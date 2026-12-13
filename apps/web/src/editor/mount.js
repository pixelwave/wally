import { processImage } from "../../../../scripts/convert-portal/vendor/processor.js";
import { renderWebGL, showMoveWebGL } from "../../../../scripts/convert-portal/vendor/webgl/pipeline.js";
import { SPECTRA6 } from "../../../../scripts/convert-portal/vendor/palettes.js";
import { DITHER_ALGORITHMS, PRESETS } from "../../../../scripts/convert-portal/vendor/presets.js";
const PANEL_W = 1200;
const PANEL_H = 1600;
const SPRITE = {
  "0,0,0": 0x0f,
  "255,255,255": 0x00,
  "255,255,0": 0x0b,
  "255,0,0": 0x06,
  "0,0,255": 0x0d,
  "0,255,0": 0x02,
};

const SHELL = `
<div class="style-editor">
  <button type="button" class="style-close" aria-label="Close">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
  </button>
  <div class="style-grid">
    <section class="stage">
      <div class="toolbar">
        <div class="seg" id="scaleSeg">
          <button type="button" class="icon is-on" data-scale="cover" data-hint="Cover" aria-label="Cover"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/></svg></button>
          <button type="button" class="icon" data-scale="fit" data-hint="Fit" aria-label="Fit"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><rect width="8" height="8" x="8" y="8" rx="1"/></svg></button>
          <button type="button" class="icon" data-scale="custom" data-hint="Move" aria-label="Move"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20"/><path d="m15 19-3 3-3-3"/><path d="m19 9 3 3-3 3"/><path d="M2 12h20"/><path d="m5 9-3 3 3 3"/><path d="m9 5 3-3 3 3"/></svg></button>
        </div>
        <div class="seg turn">
          <button type="button" class="icon" id="rotLeft" data-hint="Rotate left" aria-label="Rotate left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg></button>
          <button type="button" class="icon" id="rotRight" data-hint="Rotate right" aria-label="Rotate right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg></button>
          <button type="button" class="icon" id="mirror" data-hint="Mirror" aria-label="Mirror"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 14v2"/><path d="M12 20v2"/><path d="M12 2v2"/><path d="M12 8v2"/><path d="M20.288 16.703A1 1 0 0 0 22 16V8a1 1 0 0 0-1.712-.703l-3.99 3.991a1 1 0 0 0-.001 1.424z"/><path d="M3.712 16.703A1 1 0 0 1 2 16V8a1 1 0 0 1 1.712-.703l3.99 3.991a1 1 0 0 1 .001 1.424z"/></svg></button>
        </div>
        <div class="seg compare">
          <button type="button" class="icon" id="compare" data-hint="Compare" aria-label="Compare"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h3"/><path d="M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3"/><path d="M12 20v2"/><path d="M12 14v2"/><path d="M12 8v2"/><path d="M12 2v2"/></svg></button>
        </div>
      </div>
      <div class="frame" id="frame">
        <canvas id="original"></canvas>
        <canvas id="processed" class="processed"></canvas>
        <div class="divider" id="divider"><span class="handle"><svg viewBox="0 0 24 24" fill="none" stroke="#1a1208" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 8 4 4-4 4"/><path d="M2 12h20"/><path d="m6 8-4 4 4 4"/></svg></span></div>
      </div>
      <p class="status" id="status">Opening image…</p>
    </section>
    <section class="look">
      <h3>Look</h3>
      <div class="cluster">
        <div class="presets" id="presets" role="radiogroup" aria-label="Preset"></div>
      </div>
      <div class="cluster">
        <label>Exposure <span class="slider"><input id="exposure" type="range" min="0.5" max="2" step="0.05" value="1"><output>1.00</output></span></label>
        <label>Saturation <span class="slider"><input id="saturation" type="range" min="0" max="2" step="0.05" value="1"><output>1.00</output></span></label>
      </div>
      <div class="cluster">
        <label>Tone
          <select id="toneMode">
            <option value="contrast">Contrast</option>
            <option value="scurve">S-curve</option>
          </select>
        </label>
        <div id="contrastFields">
          <label>Contrast <span class="slider"><input id="contrast" type="range" min="0.5" max="2" step="0.05" value="1"><output>1.00</output></span></label>
        </div>
        <div id="scurveFields" hidden>
          <label>S-curve strength <span class="slider"><input id="strength" type="range" min="0" max="1" step="0.05" value="0.9"><output>0.90</output></span></label>
          <label>Shadow boost <span class="slider"><input id="shadowBoost" type="range" min="0" max="1" step="0.05" value="0"><output>0.00</output></span></label>
          <label>Highlight compress <span class="slider"><input id="highlightCompress" type="range" min="0.5" max="5" step="0.1" value="1.5"><output>1.5</output></span></label>
          <label>Midpoint <span class="slider"><input id="midpoint" type="range" min="0.3" max="0.7" step="0.05" value="0.5"><output>0.50</output></span></label>
        </div>
      </div>
      <div class="cluster">
        <label>Match
          <select id="colorMethod">
            <option value="rgb">RGB</option>
            <option value="lab">Lab</option>
          </select>
        </label>
        <label>Dither
          <select id="dither"></select>
        </label>
        <div class="toggle-row">
          <span>Compress dynamic range</span>
          <button type="button" id="compressDynamicRange" class="ios is-on" role="switch" aria-checked="true" aria-label="Compress dynamic range"><span></span></button>
        </div>
      </div>
      <div class="cluster" id="bars">
        <label>Background
          <select id="background"></select>
        </label>
      </div>
      <div class="look-actions">
        <button type="button" class="style-save" id="saveStyle">Save</button>
        <button type="button" class="style-download" id="downloadStyle" aria-label="Download .w6p" disabled>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>
        </button>
        <button type="button" class="style-remove" id="removePreset" disabled>Remove Preset</button>
      </div>
    </section>
  </div>
  <div id="hint" class="hint" hidden></div>
</div>`;

function fileName(name) {
  const base = String(name || "wally").replace(/\.[^.]+$/, "");
  const safe = base.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "wally";
  return `${safe}.w6p`;
}

function rotated(state, quarterTurns) {
  const degrees = 90 * quarterTurns * (state.flipH ? -1 : 1);
  return { rotation: (((state.rotation + degrees) % 360) + 360) % 360, flipH: state.flipH };
}

function orientCanvas(canvas, state) {
  if (state.rotation === 0 && !state.flipH) return canvas;
  const swap = state.rotation % 180 !== 0;
  const out = document.createElement("canvas");
  out.width = swap ? canvas.height : canvas.width;
  out.height = swap ? canvas.width : canvas.height;
  const ctx = out.getContext("2d");
  ctx.translate(out.width / 2, out.height / 2);
  if (state.flipH) ctx.scale(-1, 1);
  ctx.rotate((state.rotation * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

function spriteAt(data, index) {
  const key = `${data[index]},${data[index + 1]},${data[index + 2]}`;
  return SPRITE[key] ?? 0x0f;
}

function packTheoretical(canvas) {
  const { width, height, data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  if (width !== PANEL_W || height !== PANEL_H) throw new Error("unexpected size");
  const packed = new Uint8Array((width * height) / 2);
  for (let pixel = 0, out = 0; pixel < width * height; pixel += 2, out += 1) {
    packed[out] = (spriteAt(data, pixel * 4) << 4) | spriteAt(data, (pixel + 1) * 4);
  }
  return packed;
}

function frameHeader() {
  const header = new Uint8Array(16);
  header.set([0x57, 0x36, 0x50, 0x31]);
  const view = new DataView(header.buffer);
  view.setUint16(4, PANEL_W, true);
  view.setUint16(6, PANEL_H, true);
  view.setUint32(8, (PANEL_W * PANEL_H) / 2, true);
  header[12] = 1;
  return header;
}

async function zlibWrap(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function bindEditor(root, { src, name, style, onClose, onSave, onClear, defaultLook = "balanced" }) {
  const looks = ["balanced", "dynamic", "vivid", "soft", "grayscale"];
  if (!looks.includes(defaultLook)) defaultLook = "balanced";
  const ac = new AbortController();
  const signal = ac.signal;
  const $ = (id) => root.querySelector(`#${id}`);
  let dead = false;
  let scaleMode = "cover";
  let transform = { rotation: 0, flipH: false };
  let compare = false;
  let split = 50;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let decoded = null;
  let source = null;
  let timer = 0;
  let frameQueued = false;
  let panning = false;
  let splitting = false;
  let panStart = null;
  let renderSeq = 0;
  let gpuRunning = false;
  let gpuAgain = false;
  let keepPlacement = false;

  const safari =
    (/Safari/i.test(navigator.userAgent) && !/Chrome|Chromium|CriOS|Edg|OPR|Android/i.test(navigator.userAgent)) ||
    /CriOS|FxiOS|EdgiOS/i.test(navigator.userAgent);

  root.innerHTML = SHELL;
  if (safari) root.querySelector(".style-editor")?.classList.add("is-safari");

  function status(text) {
    const node = $("status");
    if (node) node.textContent = text;
  }

  function params() {
    return {
      exposure: Number($("exposure").value),
      saturation: Number($("saturation").value),
      toneMode: $("toneMode").value,
      contrast: Number($("contrast").value),
      strength: Number($("strength").value),
      shadowBoost: Number($("shadowBoost").value),
      highlightCompress: Number($("highlightCompress").value),
      midpoint: Number($("midpoint").value),
      colorMethod: $("colorMethod").value,
      ditherAlgorithm: $("dither").value,
      compressDynamicRange: $("compressDynamicRange").getAttribute("aria-checked") === "true",
    };
  }

  function layoutOpts() {
    return {
      displayWidth: PANEL_W,
      displayHeight: PANEL_H,
      palette: SPECTRA6,
      params: params(),
      scaleMode,
      backgroundColor: $("background").value,
      zoom,
      panX,
      panY,
    };
  }

  function syncNumbers() {
    root.querySelectorAll(".slider").forEach((row) => {
      const input = row.querySelector("input");
      const output = row.querySelector("output");
      if (!input || !output) return;
      const places = String(input.step || "1").includes(".") ? input.step.split(".")[1].length : 0;
      output.textContent = Number(input.value).toFixed(places);
    });
  }

  function syncTone() {
    const curve = $("toneMode").value === "scurve";
    $("contrastFields").hidden = curve;
    $("scurveFields").hidden = !curve;
  }

  function syncScale() {
    root.querySelectorAll("#scaleSeg button").forEach((button) => {
      button.classList.toggle("is-on", button.dataset.scale === scaleMode);
    });
    $("mirror").classList.toggle("is-on", transform.flipH);
    $("frame").classList.toggle("moving", scaleMode === "custom");
  }

  function syncCompare() {
    $("compare").classList.toggle("is-on", compare);
    $("frame").classList.toggle("comparing", compare);
    $("frame").style.setProperty("--split", `${split}%`);
  }

  function selectedPreset() {
    return root.querySelector("#presets button.is-on")?.dataset.preset || defaultLook;
  }

  function matchesLook(presetName) {
    const recipe = PRESETS[presetName] || PRESETS.balanced;
    if (scaleMode !== "cover" || transform.rotation || transform.flipH) return false;
    if ($("background").value !== "white") return false;
    if (selectedPreset() !== presetName) return false;
    for (const key of ["exposure", "saturation", "contrast", "strength", "shadowBoost", "highlightCompress", "midpoint"]) {
      if (recipe[key] === undefined) continue;
      if (Math.abs(Number($(key).value) - recipe[key]) > 0.001) return false;
    }
    if ($("toneMode").value !== recipe.toneMode) return false;
    if ($("colorMethod").value !== recipe.colorMethod) return false;
    if ($("dither").value !== recipe.ditherAlgorithm) return false;
    const compress = $("compressDynamicRange").getAttribute("aria-checked") === "true";
    return compress === Boolean(recipe.compressDynamicRange);
  }

  function applyPreset() {
    const recipe = PRESETS[selectedPreset()] || PRESETS.balanced;
    for (const key of ["exposure", "saturation", "contrast", "strength", "shadowBoost", "highlightCompress", "midpoint"]) {
      if (recipe[key] !== undefined) $(key).value = recipe[key];
    }
    $("toneMode").value = recipe.toneMode;
    $("colorMethod").value = recipe.colorMethod;
    $("dither").value = recipe.ditherAlgorithm;
    $("compressDynamicRange").classList.toggle("is-on", recipe.compressDynamicRange);
    $("compressDynamicRange").setAttribute("aria-checked", recipe.compressDynamicRange ? "true" : "false");
    syncNumbers();
    syncTone();
  }

  function selectPreset(presetName, apply) {
    let matched = false;
    root.querySelectorAll("#presets button").forEach((node) => {
      const on = node.dataset.preset === presetName;
      if (on) matched = true;
      node.classList.toggle("is-on", on);
      node.setAttribute("aria-checked", on ? "true" : "false");
    });
    if (!matched) {
      const fallback = root.querySelector(`#presets button[data-preset="${defaultLook}"]`);
      fallback?.classList.add("is-on");
      fallback?.setAttribute("aria-checked", "true");
    }
    if (apply) applyPreset();
  }

  function initCustom() {
    if (!source) return;
    const fit = Math.min(PANEL_W / source.width, PANEL_H / source.height);
    zoom = fit;
    panX = (PANEL_W - source.width * fit) / 2;
    panY = (PANEL_H - source.height * fit) / 2;
  }

  function previewScale() {
    const canvas = $("processed");
    const rect = canvas.getBoundingClientRect();
    return canvas.width ? rect.width / canvas.width : 1;
  }

  function paintFrame(canvas, draw) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    draw(ctx);
  }

  function quickFrame() {
    if (!source || dead) return;
    const width = source.width * zoom;
    const height = source.height * zoom;
    showMoveWebGL($("processed"), source, panX, panY, width, height);
    const canvas = $("original");
    if (canvas.width !== PANEL_W) {
      canvas.width = PANEL_W;
      canvas.height = PANEL_H;
    }
    paintFrame(canvas, (ctx) => {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(source, panX, panY, width, height);
    });
  }

  function showOriginal(image) {
    const canvas = $("original");
    if (canvas.width !== image.width) canvas.width = image.width;
    if (canvas.height !== image.height) canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0);
  }

  function finishPreview(seq) {
    if (seq !== renderSeq || dead) return;
    status("Preview only.");
  }

  function updatePreview() {
    if (!source || dead) return;
    const seq = ++renderSeq;
    status("Updating preview…");
    const options = { ...layoutOpts(), usePerceivedOutput: true, stopBeforeTone: true };
    void updatePreviewGpu(seq, options);
  }

  async function updatePreviewGpu(seq, options) {
    if (panning || dead) return;
    if (gpuRunning) {
      gpuAgain = true;
      return;
    }
    gpuRunning = true;
    try {
      if (seq !== renderSeq || panning || dead) return;
      const laid = processImage(source, options);
      if (seq !== renderSeq || dead) return;
      showOriginal(laid.originalCanvas);
      if (seq !== renderSeq || panning || dead) return;
      await renderWebGL($("processed"), laid.imageData, options.params, options.backgroundColor, laid.bgMask);
      if (seq !== renderSeq || panning || dead) return;
      finishPreview(seq);
    } catch (error) {
      if (seq === renderSeq && !dead) status(error instanceof Error ? error.message : "Preview failed.");
    } finally {
      gpuRunning = false;
      if (gpuAgain && !dead) {
        gpuAgain = false;
        updatePreview();
      }
    }
  }

  function schedule() {
    syncRemove();
    clearTimeout(timer);
    timer = setTimeout(updatePreview, 300);
  }

  function queueFrame() {
    if (frameQueued) return;
    frameQueued = true;
    requestAnimationFrame(() => {
      frameQueued = false;
      if (!dead) quickFrame();
    });
  }

  function setSourceFromTransform() {
    source = orientCanvas(decoded, transform);
    if (scaleMode === "custom") initCustom();
    updatePreview();
  }

  function read() {
    const next = {
      preset: selectedPreset(),
      scale: scaleMode,
      zoom,
      panX,
      panY,
      rotation: transform.rotation,
      mirror: transform.flipH,
      background: $("background").value,
      exposure: Number($("exposure").value),
      saturation: Number($("saturation").value),
      toneMode: $("toneMode").value,
      contrast: Number($("contrast").value),
      strength: Number($("strength").value),
      shadowBoost: Number($("shadowBoost").value),
      highlightCompress: Number($("highlightCompress").value),
      midpoint: Number($("midpoint").value),
      colorMethod: $("colorMethod").value,
      dither: $("dither").value,
      compressDynamicRange: $("compressDynamicRange").getAttribute("aria-checked") === "true",
    };
    return matchesLook(defaultLook) ? null : next;
  }

  function syncRemove() {
    const button = $("removePreset");
    if (button) button.disabled = read() === null;
  }

  function applyDefault() {
    scaleMode = "cover";
    transform = { rotation: 0, flipH: false };
    zoom = 1;
    panX = 0;
    panY = 0;
    compare = false;
    $("background").value = "white";
    selectPreset(defaultLook, true);
    syncScale();
    syncCompare();
    if (decoded) {
      source = orientCanvas(decoded, transform);
      updatePreview();
    }
    syncRemove();
  }

  async function download() {
    if (!source || dead) return;
    const button = $("downloadStyle");
    button.disabled = true;
    status("Building the .w6p…");
    try {
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (dead) return;
      const result = processImage(source, { ...layoutOpts(), usePerceivedOutput: false });
      const packed = packTheoretical(result.canvas);
      const zipped = await zlibWrap(packed);
      if (dead) return;
      const blob = new Blob([frameHeader(), zipped], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName(name);
      link.click();
      URL.revokeObjectURL(url);
      status("Preview only.");
    } catch (error) {
      if (!dead) status(error instanceof Error ? error.message : "Could not build the .w6p.");
    } finally {
      if (!dead && source) button.disabled = false;
    }
  }

  function loadPhoto(url) {
    const photo = new Image();
    photo.onload = () => {
      if (dead) return;
      decoded = document.createElement("canvas");
      decoded.width = photo.naturalWidth;
      decoded.height = photo.naturalHeight;
      decoded.getContext("2d").drawImage(photo, 0, 0);
      source = orientCanvas(decoded, transform);
      if (scaleMode === "custom" && !keepPlacement) initCustom();
      keepPlacement = false;
      syncScale();
      $("downloadStyle").disabled = false;
      updatePreview();
    };
    photo.onerror = () => {
      if (!dead) status("Could not open this image.");
    };
    photo.src = url;
  }

  for (const presetName of ["balanced", "dynamic", "vivid", "soft", "grayscale"]) {
    const recipe = PRESETS[presetName];
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.preset = presetName;
    button.textContent = presetName === "balanced" ? "Balanced" : recipe.title || presetName;
    button.setAttribute("role", "radio");
    button.addEventListener("click", () => {
      selectPreset(presetName, false);
      applyPreset();
      schedule();
    }, { signal });
    $("presets").append(button);
  }
  for (const item of DITHER_ALGORITHMS) {
    const option = document.createElement("option");
    option.value = item.value;
    option.textContent = item.title;
    $("dither").append(option);
  }
  for (const ink of ["black", "white", "yellow", "red", "blue", "green"]) {
    const option = document.createElement("option");
    option.value = ink;
    option.textContent = ink;
    $("background").append(option);
  }

  if (style) {
    keepPlacement = style.scale === "custom";
    scaleMode = style.scale;
    transform = { rotation: style.rotation || 0, flipH: Boolean(style.mirror) };
    zoom = Number(style.zoom) || 1;
    panX = Number(style.panX) || 0;
    panY = Number(style.panY) || 0;
    selectPreset(style.preset || "balanced", false);
    for (const key of ["exposure", "saturation", "contrast", "strength", "shadowBoost", "highlightCompress", "midpoint"]) {
      if (style[key] !== undefined) $(key).value = style[key];
    }
    $("toneMode").value = style.toneMode || "contrast";
    $("colorMethod").value = style.colorMethod || "rgb";
    $("dither").value = style.dither || "floyd-steinberg";
    $("background").value = style.background || "white";
    const compress = style.compressDynamicRange !== false;
    $("compressDynamicRange").classList.toggle("is-on", compress);
    $("compressDynamicRange").setAttribute("aria-checked", compress ? "true" : "false");
    syncNumbers();
    syncTone();
  } else {
    $("background").value = "white";
    selectPreset(defaultLook, true);
  }
  syncScale();
  syncCompare();
  syncRemove();

  $("toneMode").addEventListener("change", () => { syncTone(); schedule(); }, { signal });
  for (const id of ["exposure", "saturation", "contrast", "strength", "shadowBoost", "highlightCompress", "midpoint"]) {
    $(id).addEventListener("input", () => { syncNumbers(); schedule(); }, { signal });
  }
  for (const id of ["background", "colorMethod", "dither"]) $(id).addEventListener("change", schedule, { signal });
  $("compressDynamicRange").addEventListener("click", () => {
    const on = $("compressDynamicRange").getAttribute("aria-checked") !== "true";
    $("compressDynamicRange").classList.toggle("is-on", on);
    $("compressDynamicRange").setAttribute("aria-checked", on ? "true" : "false");
    schedule();
  }, { signal });
  $("compare").addEventListener("click", () => { compare = !compare; syncCompare(); }, { signal });
  root.querySelectorAll("#scaleSeg button").forEach((button) => {
    button.addEventListener("click", () => {
      const next = button.dataset.scale;
      if (next === "custom" && scaleMode !== "custom") {
        initCustom();
        compare = false;
      }
      scaleMode = next;
      syncScale();
      syncCompare();
      if (scaleMode === "custom") quickFrame();
      syncRemove();
      updatePreview();
    }, { signal });
  });
  $("rotLeft").addEventListener("click", () => {
    transform = rotated(transform, -1);
    syncScale();
    syncRemove();
    if (decoded) setSourceFromTransform();
  }, { signal });
  $("rotRight").addEventListener("click", () => {
    transform = rotated(transform, 1);
    syncScale();
    syncRemove();
    if (decoded) setSourceFromTransform();
  }, { signal });
  $("mirror").addEventListener("click", () => {
    if (scaleMode === "custom" && source) panX = PANEL_W - (panX + source.width * zoom);
    transform = { rotation: transform.rotation, flipH: !transform.flipH };
    syncScale();
    syncRemove();
    if (decoded) setSourceFromTransform();
  }, { signal });
  $("saveStyle").addEventListener("click", () => onSave(read()), { signal });
  $("removePreset").addEventListener("click", () => {
    applyDefault();
    onClear();
  }, { signal });
  $("downloadStyle").addEventListener("click", () => void download(), { signal });
  root.querySelector(".style-close").addEventListener("click", () => onClose(), { signal });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") onClose();
  }, { signal });

  function pointerFrame(event) {
    const rect = $("frame").getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, rect };
  }

  $("frame").addEventListener("pointerdown", (event) => {
    if (event.target.closest && event.target.closest("button")) return;
    if (scaleMode === "custom" && source) {
      if (compare && (event.target === $("divider") || event.target.closest?.("#divider"))) {
        splitting = true;
        $("frame").setPointerCapture(event.pointerId);
        return;
      }
      panning = true;
      panStart = { x: event.clientX, y: event.clientY, panX, panY };
      $("frame").setPointerCapture(event.pointerId);
      return;
    }
    if (!compare) return;
    splitting = true;
    const point = pointerFrame(event);
    split = Math.max(0, Math.min(100, (point.x / point.rect.width) * 100));
    syncCompare();
    $("frame").setPointerCapture(event.pointerId);
  }, { signal });

  $("frame").addEventListener("pointermove", (event) => {
    if (panning && panStart) {
      const scale = previewScale();
      panX = panStart.panX + (event.clientX - panStart.x) / scale;
      panY = panStart.panY + (event.clientY - panStart.y) / scale;
      queueFrame();
      return;
    }
    if (!splitting) return;
    const point = pointerFrame(event);
    split = Math.max(0, Math.min(100, (point.x / point.rect.width) * 100));
    syncCompare();
  }, { signal });

  function endPointer() {
    if (panning) {
      panning = false;
      panStart = null;
      clearTimeout(timer);
      updatePreview();
    }
    splitting = false;
  }
  $("frame").addEventListener("pointerup", endPointer, { signal });
  $("frame").addEventListener("pointercancel", endPointer, { signal });
  $("frame").addEventListener("wheel", (event) => {
    if (scaleMode !== "custom" || !source) return;
    event.preventDefault();
    const fit = Math.min(PANEL_W / source.width, PANEL_H / source.height);
    const limit = Math.max(PANEL_W / source.width, PANEL_H / source.height) * 5;
    const next = Math.max(fit * 0.25, Math.min(limit, zoom * (event.deltaY > 0 ? 0.95 : 1.05)));
    const point = pointerFrame(event);
    const scale = previewScale();
    const mouseX = point.x / scale;
    const mouseY = point.y / scale;
    const ratio = next / zoom;
    panX = mouseX - (mouseX - panX) * ratio;
    panY = mouseY - (mouseY - panY) * ratio;
    zoom = next;
    syncRemove();
    queueFrame();
    clearTimeout(timer);
    timer = setTimeout(updatePreview, 700);
  }, { signal, passive: false });

  const hint = $("hint");
  root.querySelectorAll("[data-hint]").forEach((button) => {
    const place = (event) => {
      hint.hidden = false;
      hint.textContent = button.dataset.hint;
      hint.style.left = `${event.clientX}px`;
      hint.style.top = `${event.clientY}px`;
    };
    button.addEventListener("pointerenter", place, { signal });
    button.addEventListener("pointermove", place, { signal });
    button.addEventListener("pointerleave", () => { hint.hidden = true; }, { signal });
  });

  loadPhoto(src);
  root.querySelector(".style-close").focus();

  return {
    destroy() {
      dead = true;
      renderSeq += 1;
      clearTimeout(timer);
      ac.abort();
    },
  };
}
