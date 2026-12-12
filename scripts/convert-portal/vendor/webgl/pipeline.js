import { finishPixels } from "../processor.js";
import { SPECTRA6 } from "../palettes.js";

const VERT = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const TONE = `#version 300 es
precision highp float;
uniform sampler2D src;
uniform float exposure;
uniform float saturation;
uniform float contrast;
uniform float strength;
uniform float shadowBoost;
uniform float highlightCompress;
uniform float midpoint;
uniform vec3 black;
uniform vec3 white;
uniform int scurve;
uniform int compress;
out vec4 outColor;

float jsround(float x) { return floor(x + 0.5); }
float to8(float x) { return clamp(jsround(x), 0.0, 255.0); }

vec3 srgbToXyz(vec3 c) {
  c /= 255.0;
  c.r = c.r > 0.04045 ? pow((c.r + 0.055) / 1.055, 2.4) : c.r / 12.92;
  c.g = c.g > 0.04045 ? pow((c.g + 0.055) / 1.055, 2.4) : c.g / 12.92;
  c.b = c.b > 0.04045 ? pow((c.b + 0.055) / 1.055, 2.4) : c.b / 12.92;
  return vec3(
    (c.r * 0.4124564 + c.g * 0.3575761 + c.b * 0.1804375) * 100.0,
    (c.r * 0.2126729 + c.g * 0.7151522 + c.b * 0.072175) * 100.0,
    (c.r * 0.0193339 + c.g * 0.119192 + c.b * 0.9503041) * 100.0
  );
}

vec3 xyzToLab(vec3 xyz) {
  vec3 t = xyz / vec3(95.047, 100.0, 108.883);
  t.x = t.x > 0.008856 ? pow(t.x, 1.0 / 3.0) : 7.787 * t.x + 16.0 / 116.0;
  t.y = t.y > 0.008856 ? pow(t.y, 1.0 / 3.0) : 7.787 * t.y + 16.0 / 116.0;
  t.z = t.z > 0.008856 ? pow(t.z, 1.0 / 3.0) : 7.787 * t.z + 16.0 / 116.0;
  return vec3(116.0 * t.y - 16.0, 500.0 * (t.x - t.y), 200.0 * (t.y - t.z));
}

vec3 labToRgb(vec3 lab) {
  float y = (lab.x + 16.0) / 116.0;
  float x = lab.y / 500.0 + y;
  float z = y - lab.z / 200.0;
  x = x > 0.206897 ? x * x * x : (x - 16.0 / 116.0) / 7.787;
  y = y > 0.206897 ? y * y * y : (y - 16.0 / 116.0) / 7.787;
  z = z > 0.206897 ? z * z * z : (z - 16.0 / 116.0) / 7.787;
  vec3 xyz = vec3(x * 95.047, y * 100.0, z * 108.883) / 100.0;
  vec3 c = vec3(
    xyz.x * 3.2404542 + xyz.y * -1.5371385 + xyz.z * -0.4985314,
    xyz.x * -0.969266 + xyz.y * 1.8760108 + xyz.z * 0.041556,
    xyz.x * 0.0556434 + xyz.y * -0.2040259 + xyz.z * 1.0572252
  );
  c.r = c.r > 0.0031308 ? 1.055 * pow(c.r, 1.0 / 2.4) - 0.055 : 12.92 * c.r;
  c.g = c.g > 0.0031308 ? 1.055 * pow(c.g, 1.0 / 2.4) - 0.055 : 12.92 * c.g;
  c.b = c.b > 0.0031308 ? 1.055 * pow(c.b, 1.0 / 2.4) - 0.055 : 12.92 * c.b;
  return vec3(to8(c.r * 255.0), to8(c.g * 255.0), to8(c.b * 255.0));
}

vec3 saturate(vec3 c) {
  if (saturation == 1.0) return c;
  float maxc = max(c.r, max(c.g, c.b));
  float minc = min(c.r, min(c.g, c.b));
  float mx = maxc / 255.0;
  float mn = minc / 255.0;
  float l = (mx + mn) * 0.5;
  if (mx == mn) return c;
  float d = mx - mn;
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
  float rf = c.r / 255.0, gf = c.g / 255.0, bf = c.b / 255.0;
  float h;
  if (mx == rf) h = ((gf - bf) / d + (c.g < c.b ? 6.0 : 0.0)) / 6.0;
  else if (mx == gf) h = ((bf - rf) / d + 2.0) / 6.0;
  else h = ((rf - gf) / d + 4.0) / 6.0;
  float ns = clamp(s * saturation, 0.0, 1.0);
  float chroma = (1.0 - abs(2.0 * l - 1.0)) * ns;
  float h6 = h * 6.0;
  float x = chroma * (1.0 - abs(h6 - 2.0 * floor(h6 / 2.0) - 1.0));
  float m = l - chroma * 0.5;
  int sector = int(floor(h * 6.0));
  vec3 p;
  if (sector == 0) p = vec3(chroma, x, 0.0);
  else if (sector == 1) p = vec3(x, chroma, 0.0);
  else if (sector == 2) p = vec3(0.0, chroma, x);
  else if (sector == 3) p = vec3(0.0, x, chroma);
  else if (sector == 4) p = vec3(x, 0.0, chroma);
  else p = vec3(chroma, 0.0, x);
  return vec3(to8((p.r + m) * 255.0), to8((p.g + m) * 255.0), to8((p.b + m) * 255.0));
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(src, p, 0).rgb * 255.0;
  c = vec3(jsround(c.r), jsround(c.g), jsround(c.b));
  if (exposure != 0.0 && exposure != 1.0) {
    c = min(vec3(255.0), vec3(jsround(c.r * exposure), jsround(c.g * exposure), jsround(c.b * exposure)));
    c = max(c, vec3(0.0));
  }
  c = saturate(c);
  if (scurve == 0) {
    if (contrast != 0.0 && contrast != 1.0) {
      c = vec3(
        to8((c.r - 128.0) * contrast + 128.0),
        to8((c.g - 128.0) * contrast + 128.0),
        to8((c.b - 128.0) * contrast + 128.0)
      );
    }
  } else if (strength != 0.0) {
    for (int i = 0; i < 3; i++) {
      float n = c[i] / 255.0;
      float result;
      if (n <= midpoint) {
        float shadowVal = midpoint == 0.0 ? 0.0 : n / midpoint;
        result = pow(shadowVal, 1.0 - strength * shadowBoost) * midpoint;
      } else {
        float highlightVal = (n - midpoint) / (1.0 - midpoint);
        result = midpoint + pow(highlightVal, 1.0 + strength * highlightCompress) * (1.0 - midpoint);
      }
      c[i] = to8(clamp(result, 0.0, 1.0) * 255.0);
    }
  }
  if (compress == 1) {
    vec3 lab = xyzToLab(srgbToXyz(c));
    float blackL = xyzToLab(srgbToXyz(black)).x;
    float whiteL = xyzToLab(srgbToXyz(white)).x;
    lab.x = blackL + (lab.x / 100.0) * (whiteL - blackL);
    c = labToRgb(lab);
  }
  outColor = vec4(c / 255.0, 1.0);
}`;

const BLIT = `#version 300 es
precision highp float;
uniform sampler2D src;
out vec4 outColor;
void main() {
  ivec2 size = textureSize(src, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  p.y = size.y - 1 - p.y;
  outColor = texelFetch(src, p, 0);
}`;

const MOVE = `#version 300 es
precision highp float;
uniform sampler2D src;
uniform vec4 place;
uniform vec2 view;
out vec4 outColor;
void main() {
  vec2 p = vec2(gl_FragCoord.x, view.y - gl_FragCoord.y);
  vec2 local = (p - place.xy) / place.zw;
  if (local.x < 0.0 || local.y < 0.0 || local.x > 1.0 || local.y > 1.0) {
    outColor = vec4(1.0);
    return;
  }
  outColor = texture(src, vec2(local.x, 1.0 - local.y));
}`;

let gl = null;
let toneProg = null;
let blitProg = null;
let moveProg = null;
let moveTex = null;
let moveSource = null;
let srcTex = null;
let dstTex = null;
let fb = null;
let width = 0;
let height = 0;

function compile(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "shader failed");
  }
  return shader;
}

function program(fragment) {
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || "link failed");
  }
  return prog;
}

function uniform(prog, name) {
  return gl.getUniformLocation(prog, name);
}

function ensure(canvas, w, h) {
  if (!gl || gl.canvas !== canvas || canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    gl = canvas.getContext("webgl2", { premultipliedAlpha: false, alpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    toneProg = program(TONE);
    blitProg = program(BLIT);
    moveProg = program(MOVE);
    moveTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, moveTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    moveSource = null;
    srcTex = gl.createTexture();
    dstTex = gl.createTexture();
    for (const tex of [srcTex, dstTex]) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    fb = gl.createFramebuffer();
    width = w;
    height = h;
  }
  return gl;
}

export function showMoveWebGL(canvas, source, panX, panY, drawnW, drawnH) {
  const context = ensure(canvas, 1200, 1600);
  context.bindFramebuffer(context.FRAMEBUFFER, null);
  context.viewport(0, 0, 1200, 1600);
  context.disable(context.SCISSOR_TEST);
  if (moveSource !== source) {
    context.bindTexture(context.TEXTURE_2D, moveTex);
    context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, true);
    context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, context.RGBA, context.UNSIGNED_BYTE, source);
    moveSource = source;
  }
  context.useProgram(moveProg);
  context.activeTexture(context.TEXTURE0);
  context.bindTexture(context.TEXTURE_2D, moveTex);
  context.uniform4f(
    uniform(moveProg, "place"),
    Math.round(panX),
    Math.round(panY),
    Math.round(drawnW),
    Math.round(drawnH),
  );
  context.uniform2f(uniform(moveProg, "view"), 1200, 1600);
  context.drawArrays(context.TRIANGLES, 0, 3);
}

export function renderWebGL(canvas, imageData, params, backgroundColor, bgMask) {
  const w = imageData.width;
  const h = imageData.height;
  const context = ensure(canvas, w, h);
  context.bindTexture(context.TEXTURE_2D, srcTex);
  context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, false);
  context.texImage2D(context.TEXTURE_2D, 0, context.RGBA8, w, h, 0, context.RGBA, context.UNSIGNED_BYTE, imageData.data);
  context.bindTexture(context.TEXTURE_2D, dstTex);
  context.texImage2D(context.TEXTURE_2D, 0, context.RGBA8, w, h, 0, context.RGBA, context.UNSIGNED_BYTE, null);
  context.bindFramebuffer(context.FRAMEBUFFER, fb);
  context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, dstTex, 0);
  context.viewport(0, 0, w, h);
  context.useProgram(toneProg);
  context.activeTexture(context.TEXTURE0);
  context.bindTexture(context.TEXTURE_2D, srcTex);
  const set = (name, value) => context.uniform1f(uniform(toneProg, name), value);
  set("exposure", params.exposure);
  set("saturation", params.saturation);
  set("contrast", params.contrast);
  set("strength", params.strength || 0);
  set("shadowBoost", params.shadowBoost || 0);
  set("highlightCompress", params.highlightCompress || 0);
  set("midpoint", params.midpoint ?? 0.5);
  context.uniform1i(uniform(toneProg, "scurve"), params.toneMode === "scurve" ? 1 : 0);
  context.uniform1i(uniform(toneProg, "compress"), params.compressDynamicRange ? 1 : 0);
  const black = SPECTRA6.perceived.black;
  const white = SPECTRA6.perceived.white;
  context.uniform3f(uniform(toneProg, "black"), black.r, black.g, black.b);
  context.uniform3f(uniform(toneProg, "white"), white.r, white.g, white.b);
  context.drawArrays(context.TRIANGLES, 0, 3);
  const raw = new Uint8ClampedArray(w * h * 4);
  context.readPixels(0, 0, w, h, context.RGBA, context.UNSIGNED_BYTE, raw);
  const view = { width: w, height: h, data: raw };
  finishPixels(view, {
    params: {
      exposure: 1,
      saturation: 1,
      contrast: 1,
      toneMode: "contrast",
      strength: 0,
      shadowBoost: 0,
      highlightCompress: 0,
      midpoint: 0.5,
      colorMethod: params.colorMethod || "rgb",
      ditherAlgorithm: params.ditherAlgorithm || "floyd-steinberg",
      compressDynamicRange: false,
    },
    palette: SPECTRA6,
    usePerceivedOutput: true,
    backgroundColor,
    bgMask,
  });
  context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, false);
  context.bindTexture(context.TEXTURE_2D, dstTex);
  context.texImage2D(context.TEXTURE_2D, 0, context.RGBA8, w, h, 0, context.RGBA, context.UNSIGNED_BYTE, raw);
  context.bindFramebuffer(context.FRAMEBUFFER, null);
  context.viewport(0, 0, w, h);
  context.useProgram(blitProg);
  context.drawArrays(context.TRIANGLES, 0, 3);
}
