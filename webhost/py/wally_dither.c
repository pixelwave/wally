/* Standalone copy of the lab EE02 dither. No Python headers. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
enum { INK_COUNT = 6 };
typedef struct { int dx, dy; float weight; } Tap;
static const Tap FLOYD[] = {
    {1, 0, 7.0f / 16.0f}, {-1, 1, 3.0f / 16.0f}, {0, 1, 5.0f / 16.0f}, {1, 1, 1.0f / 16.0f},
};
static const Tap STUCKI[] = {
    {1, 0, 8.0f / 42.0f},  {2, 0, 4.0f / 42.0f},  {-2, 1, 2.0f / 42.0f}, {-1, 1, 4.0f / 42.0f},
    {0, 1, 8.0f / 42.0f},  {1, 1, 4.0f / 42.0f},  {2, 1, 2.0f / 42.0f},  {-2, 2, 1.0f / 42.0f},
    {-1, 2, 2.0f / 42.0f}, {0, 2, 4.0f / 42.0f},  {1, 2, 2.0f / 42.0f},  {2, 2, 1.0f / 42.0f},
};
static const Tap BURKES[] = {
    {1, 0, 8.0f / 32.0f}, {2, 0, 4.0f / 32.0f}, {-2, 1, 2.0f / 32.0f}, {-1, 1, 4.0f / 32.0f},
    {0, 1, 8.0f / 32.0f}, {1, 1, 4.0f / 32.0f}, {2, 1, 2.0f / 32.0f},
};
static const Tap SIERRA[] = {
    {1, 0, 5.0f / 32.0f},  {2, 0, 3.0f / 32.0f},  {-2, 1, 2.0f / 32.0f}, {-1, 1, 4.0f / 32.0f},
    {0, 1, 5.0f / 32.0f},  {1, 1, 4.0f / 32.0f},  {2, 1, 2.0f / 32.0f},  {-1, 2, 2.0f / 32.0f},
    {0, 2, 3.0f / 32.0f},  {1, 2, 2.0f / 32.0f},
};

static float clampf(float v, float lo, float hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static float srgb_to_lin(float c) {
    c /= 255.0f;
    if (c <= 0.04045f) return c / 12.92f;
    return powf((c + 0.055f) / 1.055f, 2.4f);
}

static void rgb_to_xyz(float r, float g, float b, float *x, float *y, float *z) {
    r = srgb_to_lin(r);
    g = srgb_to_lin(g);
    b = srgb_to_lin(b);
    *x = (r * 0.4124564f + g * 0.3575761f + b * 0.1804375f) * 100.0f;
    *y = (r * 0.2126729f + g * 0.7151522f + b * 0.0721750f) * 100.0f;
    *z = (r * 0.0193339f + g * 0.1191920f + b * 0.9503041f) * 100.0f;
}

static float lab_f(float t) {
    if (t > 0.008856f) return cbrtf(t);
    return 7.787f * t + 16.0f / 116.0f;
}

static void rgb_to_lab(float r, float g, float b, float *L, float *a, float *bb) {
    float x, y, z;
    rgb_to_xyz(r, g, b, &x, &y, &z);
    x = lab_f(x / 95.047f);
    y = lab_f(y / 100.0f);
    z = lab_f(z / 108.883f);
    *L = 116.0f * y - 16.0f;
    *a = 500.0f * (x - y);
    *bb = 200.0f * (y - z);
}

static float lab_finv(float t) {
    if (t > 0.206897f) return t * t * t;
    return (t - 16.0f / 116.0f) / 7.787f;
}

static float lin_to_srgb(float c) {
    if (c <= 0.0031308f) c = 12.92f * c;
    else c = 1.055f * powf(c, 1.0f / 2.4f) - 0.055f;
    return clampf(c * 255.0f, 0.0f, 255.0f);
}

static void lab_to_rgb(float L, float a, float bb, float *r, float *g, float *b) {
    float y = (L + 16.0f) / 116.0f;
    float x = a / 500.0f + y;
    float z = y - bb / 200.0f;
    x = lab_finv(x) * 95.047f;
    y = lab_finv(y) * 100.0f;
    z = lab_finv(z) * 108.883f;
    x /= 100.0f;
    y /= 100.0f;
    z /= 100.0f;
    *r = lin_to_srgb(x * 3.2404542f + y * -1.5371385f + z * -0.4985314f);
    *g = lin_to_srgb(x * -0.9692660f + y * 1.8760108f + z * 0.0415560f);
    *b = lin_to_srgb(x * 0.0556434f + y * -0.2040259f + z * 1.0572252f);
}

static void apply_exposure(float *px, size_t n, float exposure) {
    size_t i;
    if (exposure == 1.0f) return;
    for (i = 0; i < n * 3; i++) px[i] = clampf(px[i] * exposure, 0.0f, 255.0f);
}

static void apply_contrast(float *px, size_t n, float contrast) {
    size_t i;
    if (contrast == 1.0f) return;
    for (i = 0; i < n * 3; i++)
        px[i] = clampf((px[i] - 128.0f) * contrast + 128.0f, 0.0f, 255.0f);
}

static void apply_saturation(float *px, size_t n, float saturation) {
    size_t i;
    if (saturation == 1.0f) return;
    for (i = 0; i < n; i++) {
        float r = px[i * 3] / 255.0f;
        float g = px[i * 3 + 1] / 255.0f;
        float b = px[i * 3 + 2] / 255.0f;
        float maxv = r > g ? (r > b ? r : b) : (g > b ? g : b);
        float minv = r < g ? (r < b ? r : b) : (g < b ? g : b);
        float l = (maxv + minv) * 0.5f;
        float d, s, h, new_s, c, x, m, rp, gp, bp;
        int sector;
        if (maxv == minv) continue;
        d = maxv - minv;
        s = l > 0.5f ? d / (2.0f - maxv - minv) : d / (maxv + minv);
        if (maxv == r) h = (g - b) / d + (g < b ? 6.0f : 0.0f);
        else if (maxv == g) h = (b - r) / d + 2.0f;
        else h = (r - g) / d + 4.0f;
        h /= 6.0f;
        new_s = clampf(s * saturation, 0.0f, 1.0f);
        c = (1.0f - fabsf(2.0f * l - 1.0f)) * new_s;
        x = c * (1.0f - fabsf(fmodf(h * 6.0f, 2.0f) - 1.0f));
        m = l - c * 0.5f;
        sector = (int) (h * 6.0f);
        if (sector < 0) sector = 0;
        if (sector > 5) sector = 5;
        rp = gp = bp = 0.0f;
        if (sector == 0) { rp = c; gp = x; }
        else if (sector == 1) { rp = x; gp = c; }
        else if (sector == 2) { gp = c; bp = x; }
        else if (sector == 3) { gp = x; bp = c; }
        else if (sector == 4) { rp = x; bp = c; }
        else { rp = c; bp = x; }
        px[i * 3] = clampf((rp + m) * 255.0f, 0.0f, 255.0f);
        px[i * 3 + 1] = clampf((gp + m) * 255.0f, 0.0f, 255.0f);
        px[i * 3 + 2] = clampf((bp + m) * 255.0f, 0.0f, 255.0f);
    }
}

static void apply_scurve(float *px, size_t n, float strength, float shadow, float highlight, float midpoint) {
    size_t i;
    if (strength == 0.0f) return;
    for (i = 0; i < n * 3; i++) {
        float v = px[i] / 255.0f;
        float result;
        if (v <= midpoint) {
            float shadow_val = midpoint <= 0.0f ? 0.0f : v / midpoint;
            result = powf(shadow_val, 1.0f - strength * shadow) * midpoint;
        } else {
            float span = 1.0f - midpoint;
            float highlight_val = span <= 0.0f ? 0.0f : (v - midpoint) / span;
            result = midpoint + powf(highlight_val, 1.0f + strength * highlight) * span;
        }
        px[i] = clampf(result, 0.0f, 1.0f) * 255.0f;
    }
}

static void compress_range(float *px, size_t n, float blackL, float whiteL) {
    size_t i;
    for (i = 0; i < n; i++) {
        float L, a, b;
        rgb_to_lab(px[i * 3], px[i * 3 + 1], px[i * 3 + 2], &L, &a, &b);
        L = blackL + (L / 100.0f) * (whiteL - blackL);
        lab_to_rgb(L, a, b, &px[i * 3], &px[i * 3 + 1], &px[i * 3 + 2]);
    }
}

static int closest_rgb(float r, float g, float b, const float pal[INK_COUNT][3]) {
    int i, best = 0;
    float best_d = 1.0e30f;
    for (i = 0; i < INK_COUNT; i++) {
        float dr = r - pal[i][0];
        float dg = g - pal[i][1];
        float db = b - pal[i][2];
        float d = dr * dr + dg * dg + db * db;
        if (d < best_d) {
            best_d = d;
            best = i;
        }
    }
    return best;
}

static int closest_lab(float r, float g, float b, const float lab[INK_COUNT][3]) {
    int i, best = 0;
    float L, a, bb, best_d = 1.0e30f;
    rgb_to_lab(r, g, b, &L, &a, &bb);
    for (i = 0; i < INK_COUNT; i++) {
        float dL = L - lab[i][0];
        float da = a - lab[i][1];
        float db = bb - lab[i][2];
        float d = dL * dL + da * da + db * db;
        if (d < best_d) {
            best_d = d;
            best = i;
        }
    }
    return best;
}

static void diffuse(float *err, int w, int h, int x, int y, float er, float eg, float eb, const Tap *taps, int nt) {
    int i;
    for (i = 0; i < nt; i++) {
        int nx = x + taps[i].dx;
        int ny = y + taps[i].dy;
        size_t idx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        idx = ((size_t) ny * (size_t) w + (size_t) nx) * 3;
        err[idx] += er * taps[i].weight;
        err[idx + 1] += eg * taps[i].weight;
        err[idx + 2] += eb * taps[i].weight;
    }
}


static int run(const unsigned char *rgb, int width, int height,
               float exposure, float saturation, float contrast, float strength,
               float shadow, float highlight, float midpoint,
               int tone_mode, int method, int algorithm, int compress,
               const unsigned char *perceived, unsigned char *out) {
    static const unsigned char sprites[6] = {0x0F, 0x00, 0x0B, 0x06, 0x0D, 0x02};
    float pal[INK_COUNT][3];
    float lab[INK_COUNT][3];
    unsigned char sprite[INK_COUNT];
    float *px = NULL;
    float *err = NULL;
    const Tap *taps = FLOYD;
    int nt = 4;
    size_t n;
    int y, i;
    n = (size_t) width * (size_t) height;
    if (algorithm == 1) { taps = STUCKI; nt = 12; }
    else if (algorithm == 2) { taps = BURKES; nt = 7; }
    else if (algorithm == 3) { taps = SIERRA; nt = 10; }
    else if (algorithm == 4) { taps = NULL; nt = 0; }
    else { taps = FLOYD; nt = 4; }
    for (i = 0; i < INK_COUNT; i++) {
        pal[i][0] = perceived[i * 3];
        pal[i][1] = perceived[i * 3 + 1];
        pal[i][2] = perceived[i * 3 + 2];
        sprite[i] = sprites[i] & 15;
        if (method == 1) rgb_to_lab(pal[i][0], pal[i][1], pal[i][2], &lab[i][0], &lab[i][1], &lab[i][2]);
    }
    px = malloc(n * 3 * sizeof(float));
    err = calloc(n * 3, sizeof(float));
    if (px == NULL || err == NULL) return 1;
    for (size_t k = 0; k < n * 3; k++) px[k] = rgb[k];
    apply_exposure(px, n, exposure);
    apply_saturation(px, n, saturation);
    if (tone_mode == 1) apply_scurve(px, n, strength, shadow, highlight, midpoint);
    else apply_contrast(px, n, contrast);
    if (compress) {
        float blackL, a, b, whiteL;
        rgb_to_lab(pal[0][0], pal[0][1], pal[0][2], &blackL, &a, &b);
        rgb_to_lab(pal[1][0], pal[1][1], pal[1][2], &whiteL, &a, &b);
        compress_range(px, n, blackL, whiteL);
    }
    for (y = 0; y < height; y++) {
        int x;
        for (x = 0; x < width; x++) {
            size_t pix = (size_t) y * (size_t) width + (size_t) x;
            size_t ei = pix * 3;
            float r = clampf(px[ei] + err[ei], 0.0f, 255.0f);
            float g = clampf(px[ei + 1] + err[ei + 1], 0.0f, 255.0f);
            float b = clampf(px[ei + 2] + err[ei + 2], 0.0f, 255.0f);
            int ink = method == 1 ? closest_lab(r, g, b, lab) : closest_rgb(r, g, b, pal);
            out[pix] = sprite[ink];
            if (taps != NULL)
                diffuse(err, width, height, x, y, r - pal[ink][0], g - pal[ink][1], b - pal[ink][2], taps, nt);
        }
    }
    free(px);
    free(err);
    return 0;
}

int main(int argc, char **argv) {
    int width, height, tone_mode, method, algorithm, compress;
    double exposure, saturation, contrast, strength, shadow, highlight, midpoint;
    size_t n;
    unsigned char *rgb, *out;
    unsigned char perceived[18];
    int i;
    if (argc != 32) return 2;
    width = atoi(argv[1]);
    height = atoi(argv[2]);
    exposure = atof(argv[3]);
    saturation = atof(argv[4]);
    contrast = atof(argv[5]);
    strength = atof(argv[6]);
    shadow = atof(argv[7]);
    highlight = atof(argv[8]);
    midpoint = atof(argv[9]);
    tone_mode = atoi(argv[10]);
    method = atoi(argv[11]);
    algorithm = atoi(argv[12]);
    compress = atoi(argv[13]);
    for (i = 0; i < 18; i++) perceived[i] = (unsigned char) atoi(argv[14 + i]);
    if (width <= 0 || height <= 0 || (width % 2) != 0) return 2;
    n = (size_t) width * (size_t) height;
    rgb = malloc(n * 3);
    out = malloc(n);
    if (rgb == NULL || out == NULL) return 1;
    if (fread(rgb, 1, n * 3, stdin) != n * 3) return 2;
    if (run(rgb, width, height, (float) exposure, (float) saturation, (float) contrast,
            (float) strength, (float) shadow, (float) highlight, (float) midpoint,
            tone_mode, method, algorithm, compress, perceived, out) != 0) return 1;
    if (fwrite(out, 1, n, stdout) != n) return 1;
    free(rgb);
    free(out);
    return 0;
}
