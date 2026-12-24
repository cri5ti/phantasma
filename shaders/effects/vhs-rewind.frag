// @name  VHS rewind
// @desc  a tape being rewound: noise bands sweeping up, torn lines, dropouts, a skewed bottom strip and smeared colour
// @param amount   number 0.8 0 1
// @param bands    number 3 1 8 1 label="Noise bands" hint="how many tracking bands sweep the picture"
// @param speed    number 1.1 0 5 0.05 label="Sweep speed" hint="bands per second, upwards"
// @param tear     number 90 0 500 1 hint="how far the lines inside a band are thrown sideways, stage px"
// @param smear    number 16 0 80 0.5 hint="colour smear, stage px"
// @param statik   number 0.7 0 1 label="Static" hint="snow inside the bands and a little everywhere"
// @param dropouts number 0.5 0 1 hint="short white streaks"
// @param slip     number 0.35 0 1 label="Vertical slip" hint="the picture now and then jumps up with a black bar"
// @param head     number 0.6 0 1 label="Head switching" hint="the skewed, noisy strip at the bottom"
// @param wash     number 0.4 0 1 label="Washed colour" hint="paler, flatter, a little greener"
// @param onBeat   number 0 0 1 label="Only on beats" hint="0 = all the time, 1 = bursts on the beat"

float h(vec2 p){ p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

void main(){
  float k = u_amount * mix(1.0, clamp(uPulse * 1.6, 0.0, 1.0), u_onBeat);
  float px = uPx / uRes.x;                                            // stage px → uv.x
  float tick = mod(floor(uTime * 25.0), 911.0);                       // the tape's own frame rate
  float y = vUv.y * uRes.y / uPx;                                     // stage px from the bottom
  float line = floor(y / 3.0);                                        // one tape line is 3 stage px

  // vertical slip: now and then the picture jumps up and settles, leaving a black sync bar behind
  float st = uTime * 1.7, sid = floor(st), sf = fract(st);
  float sv = h(vec2(sid, 3.0));
  float off = step(0.55, sv) * (0.12 + 0.5 * (sv - 0.55) / 0.45) * pow(1.0 - sf, 3.0) * u_slip * k;
  float wrapped = fract(vUv.y - off);
  float syncBar = off > 0.002 ? 1.0 - smoothstep(0.0, 0.05 + off * 0.1, wrapped) : 0.0;
  float vy = wrapped;

  // tracking bands: sharp lower edge, soft fade above, each at its own speed and height
  float band = 0.0, bandEdge = 0.0, bandSnow = 0.0;
  for (int i = 0; i < 8; i++) {
    if (float(i) >= u_bands) break;
    float fi = float(i), r = h(vec2(fi, 17.0));
    float pos = fract(r * 9.0 + uTime * u_speed * (0.55 + 0.9 * r) * 0.35);
    float ht = 0.07 + 0.14 * h(vec2(fi, 5.0));
    float d = fract(vy - pos);
    float m = smoothstep(0.0, 0.006, d) * (1.0 - smoothstep(ht * 0.25, ht, d));
    band = max(band, m);
    bandSnow = max(bandSnow, m * pow(1.0 - clamp(d / ht, 0.0, 1.0), 2.2));
    bandEdge = max(bandEdge, smoothstep(0.03, 0.0, abs(d - 0.003)));   // the hard bright line at the foot of a band
  }
  band *= k; bandSnow *= k;

  // head switching: the bottom strip is dragged sideways, more the lower it is, and noisy
  float zone = 1.0 - smoothstep(0.0, 0.09, vy);
  float hz = zone * zone * u_head * k;

  // per-line sideways tear: a little everywhere, a lot inside bands, a skew in the head zone
  float lj = h(vec2(line, tick)) - 0.5, lj2 = h(vec2(line, tick + 53.0)) - 0.5;
  float dxPx = lj * 6.0 * k + lj * 2.0 * u_tear * band + lj2 * 0.6 * u_tear * band * band;
  dxPx += hz * (70.0 + 120.0 * lj2) + zone * u_head * k * lj * 40.0;
  float bend = (noise(vec2(vy * 7.0, uTime * 3.0)) - 0.5) * 14.0 * k;          // the whole picture sways a little
  float dx = (dxPx + bend) * px;

  vec2 uv = vec2(vUv.x + dx, vy);
  uv.x = abs(uv.x);                                                  // mirror at the edges instead of wrapping
  uv.x = 1.0 - abs(1.0 - uv.x);

  // colour smear: red drags to the right, blue to the left, more in bands
  float s = u_smear * k * (0.5 + 1.5 * band + zone) * px;
  vec4 g = src(uv);
  float r = 0.0, b = 0.0, a = g.a;
  for (int t = 0; t < 5; t++) {
    float o = float(t) / 4.0;
    vec4 pr = src(uv + vec2(s * o, 0.0)), pb = src(uv - vec2(s * o, 0.0));
    r += pr.r * 0.2; b += pb.b * 0.2; a = max(a, max(pr.a, pb.a));
  }
  vec3 c = vec3(r, g.g, b);

  // tape wear: paler, flatter, slightly green, a touch brighter
  float w = u_wash * k;
  c = mix(c, vec3(luma(c)), 0.45 * w);
  c = (c - 0.5) * (1.0 - 0.18 * w) + 0.5 + vec3(-0.01, 0.025, -0.01) * w + 0.03 * w;

  // static: coarse horizontal flecks, strong in bands and head zone
  vec2 cell = vec2(floor(gl_FragCoord.x / max(1.0, 4.0 * uPx)), line);
  float n1 = h(cell + tick * 7.13), n2 = h(vec2(floor(gl_FragCoord.x / max(1.0, 14.0 * uPx)), line) + tick * 3.7 + 100.0);
  float snow = clamp(0.25 + 0.75 * mix(n1, n2, 0.4), 0.0, 1.0);
  float cover = clamp(bandSnow * 1.1 + hz * 0.9, 0.0, 1.0) * u_statik;
  c = mix(c, vec3(snow), cover);
  c += (n1 - 0.5) * 0.16 * u_statik * k;                             // a light veil over everything
  c += bandEdge * band * 0.4 * u_statik;                            // the bright foot line of each band

  // dropouts: short white streaks on single lines
  float dl = h(vec2(line, tick + 13.0));
  float don = step(1.0 - 0.03 * u_dropouts * k, dl);
  float sx = h(vec2(line, tick + 29.0)), len = 0.04 + 0.3 * h(vec2(line, tick + 57.0));
  float dseg = step(sx, vUv.x) * step(vUv.x, sx + len) * don;
  c = mix(c, vec3(0.95), dseg * (0.55 + 0.45 * n1));
  a = max(a, dseg);

  c *= 1.0 - syncBar;
  a = max(a, syncBar);
  outColor = vec4(clamp(c, 0.0, 1.0), clamp(max(a, cover), 0.0, 1.0));
}
