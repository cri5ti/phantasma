// @name  Handheld camera
// @desc  camera shake: sway, hand tremor, bumps and footsteps, with motion blur and rolling shutter
// @param amount     number 1    0 4    0.01 group=Shake hint="overall strength, scales all the travel below (keyframe or audio-drive this one)"
// @param speed      number 1    0 4    0.01 integrate group=Shake hint="tempo of the whole motion (keyframe it to speed up or calm down)"
// @param seed       int    1    0 999       static group=Shake hint="another take: same character, different motion"
// @param x          number 18   0 200  0.5  group=Travel label="Side to side" hint="furthest it moves, stage px"
// @param y          number 14   0 200  0.5  group=Travel label="Up and down" hint="furthest it moves, stage px"
// @param roll       number 0.6  0 15   0.05 group=Travel hint="furthest it rotates, degrees"
// @param push       number 0.6  0 15   0.1  group=Travel label="In and out" hint="furthest it breathes closer / further, % of size"
// @param tilt       number 0.8  0 15   0.05 group=Travel label="Perspective" hint="the lens turning off axis (keystoning), degrees"
// @param sway       number 0.8  0 1    0.01 group=Character hint="slow drift of the arms and body"
// @param swayRate   number 0.7  0.05 3 0.05 static group=Character label="Sway rate" hint="per second"
// @param tremor     number 0.25 0 1    0.01 group=Character hint="fine jitter of the hands"
// @param tremorRate number 8    2 20   0.5  static group=Character label="Tremor rate" hint="per second"
// @param jolts      number 0.2  0 1    0.01 group=Character hint="sudden knocks that ring out"
// @param joltRate   number 0.8  0.1 6  0.1  static group=Character label="Jolt rate" hint="knocks per second, on average"
// @param walk       number 0    0 1    0.01 group=Character label="Walking" hint="footstep bob and weight shift"
// @param stepRate   number 1.8  0.5 4  0.05 static group=Character label="Step rate" hint="steps per second"
// @param beat       number 0    0 1    0.01 group=Character label="Beat kick" hint="a knock on every beat"
// @param shutter    number 180  0 3600 1    group=Lens label="Shutter angle" hint="motion blur: how long the shutter is open, as part of a frame in degrees. 180 = film look, 360 = the whole frame, 0 = off; 720+ smears several frames of shake together"
// @param blurAmt    number 1    0 10   0.05 group=Lens label="Blur amount" hint="multiplies how far the picture travels while the shutter is open, without changing the shake itself or its timing: 1 = as filmed, 4 = four times the streak. Past ~1 the picture may run out at the edges (see Edges)"
// @param shift      number 0    -360 360 1 group=Lens label="Shutter shift" hint="when the shutter opens: 0 = centred on the frame, negative = the blur trails behind the frame's moment, positive = it leads (no effect with the shutter off)"
// @param samples    int    64   4 256        static group=Lens label="Max samples" hint="most moments averaged across the shutter. Fewer are used where the shake is small; past this the blur turns to fine noise instead of a smooth streak. Long blurs need more (render time grows with it)"
// @param rolling    number 0    0 60   0.5  group=Lens label="Rolling shutter" hint="sensor readout, ms: fast moves skew and wobble (phones ~15–30)"
// @param autocrop   bool   true             group=Frame label="Auto crop" hint="zoom in just enough that no edge ever shows (follows Amount and the travel)"
// @param crop       number 0    0 50   0.5  group=Frame label="Extra crop" hint="zoom in by %"
// @param edges      select mirror options=mirror,stretch,transparent group=Frame hint="what shows past the picture's edges, if anything does"

// value 0..1 of lattice point i in channel ch: integer hash, the same on every GPU
float h1(float i, int ch){
  uint v = uint(int(i)) * 1597334673u ^ uint(ch + int(u_seed) * 131 + 1) * 3812015801u;
  v = (v ^ (v >> 16)) * 2246822519u;
  v = (v ^ (v >> 13)) * 3266489917u;
  return float((v ^ (v >> 16)) >> 8) / 16777216.0;
}

// smooth 1D gradient noise, -1..1, zero on average
float gn(float t, int ch){
  float i = floor(t), f = t - i;
  float a = (h1(i, ch) * 2.0 - 1.0) * f, b = (h1(i + 1.0, ch) * 2.0 - 1.0) * (f - 1.0);
  return 2.0 * mix(a, b, f * f * f * (f * (f * 6.0 - 15.0) + 10.0));
}

/** a knock s seconds after it landed: out, back, and ringing down */
float ring(float s){ return s > 0.0 ? 1.6 * exp(-8.0 * s) * sin(30.0 * s) : 0.0; }

// anything past 0.6 is eased into 1: the travel settings are hard limits (which is what Auto crop relies on)
float limit(float r){ float a = abs(r); return a < 0.6 ? r : sign(r) * (0.6 + 0.4 * tanh((a - 0.6) / 0.4)); }

// channels: 0 side, 1 up, 2 roll, 3 push, 4 yaw, 5 pitch — each -1..1
void pose(float time, out float c[6]){
  // (the speed added up so far, not time × speed: a keyframed speed changes the pace without jumping)
  float t = u_speedPhase + (time - uTime) * u_speed;
  // bumps: at most one per slot of 1 / rate seconds; the last few are still ringing
  float knock[6] = float[6](0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  if (u_jolts > 0.0) {
    float slot = floor(t * u_joltRate);
    for (int k = 0; k < 4; k++) {
      float n = slot - float(k);
      if (h1(n, 40) > 0.75) continue;
      float e = ring(t - (n + h1(n, 41)) / u_joltRate) * (0.4 + 0.6 * h1(n, 42));
      for (int i = 0; i < 6; i++) knock[i] += e * (h1(n, 50 + i) * 2.0 - 1.0);
    }
  }
  // footsteps: a dip at every footfall, the weight shifting side to side every other one
  float step1 = 3.14159265 * u_stepRate * t;
  float bob = (abs(sin(step1)) - 0.637) * 1.3, shift = sin(step1);
  float walking[6] = float[6](0.55 * shift, bob, 0.5 * sin(step1 + 0.5), 0.25 * bob, 0.35 * shift, 0.45 * bob);
  // the beat: uPulse = exp(-since / 0.15) gives back how long ago it was
  float since = -0.15 * log(max(uPulse, 1e-20)) + (time - uTime), nth = floor(uBeat);
  float kick = u_beat > 0.0 ? ring(since) : 0.0;
  for (int i = 0; i < 6; i++) {
    float ts = t * u_swayRate + float(i) * 17.31, tt = t * u_tremorRate + float(i) * 5.77;
    float r = u_sway * (gn(ts, i) + 0.4 * gn(ts * 2.17 + 3.1, i + 10));
    r += u_tremor * (i == 3 ? 0.15 : 0.45) * (gn(tt, i + 20) + 0.5 * gn(tt * 1.93 + 1.7, i + 30));
    r += u_jolts * knock[i] + u_walk * walking[i];
    r += u_beat * kick * (h1(nth, 60 + i) > 0.5 ? 1.0 : -1.0) * (0.5 + 0.5 * h1(nth, 70 + i));
    c[i] = limit(r);
  }
}

// the poses sampled across the shutter (NK of them, 6 channels each, the middle one the frame's own)
float P[90], tmp[6];
int NK = 1;

// the pose at shutter position s (-1 = opens, 1 = closes): a parabola through 3 poses, a Catmull-Rom spline through more.
// Blur amount stretches it about the middle one
void posture(float s, out float c[6]){
  int mid = NK / 2;
  if (NK < 3) { for (int i = 0; i < 6; i++) c[i] = P[i]; return; }
  float x = (0.5 * s + 0.5) * float(NK - 1);
  int j = clamp(int(floor(x)), 0, NK - 2);
  float f = x - float(j);
  int j0 = max(j - 1, 0), j3 = min(j + 2, NK - 1);
  for (int i = 0; i < 6; i++) {
    float r;
    if (NK == 3) {
      float a = P[i], b = P[12 + i], m = P[6 + i];
      r = m + 0.5 * s * (b - a) + 0.5 * s * s * (a + b - 2.0 * m);
    } else {
      float p0 = P[j0 * 6 + i], p1 = P[j * 6 + i], p2 = P[(j + 1) * 6 + i], p3 = P[j3 * 6 + i];
      r = p1 + 0.5 * f * (p2 - p0 + f * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3 + f * (3.0 * (p1 - p2) + p3 - p0)));
    }
    float m = P[mid * 6 + i];
    c[i] = m + u_blurAmt * (r - m);
  }
}

void main(){
  vec2 size = uRes / uPx, half_ = 0.5 * size;                       // the picture, stage px
  float amt = max(u_amount, 0.0), focal = 0.6 * length(size);
  vec2 travel = vec2(u_x, u_y) * amt;
  float roll = radians(min(u_roll * amt, 45.0)), push = min(u_push * amt * 0.01, 0.5), tilt = radians(min(u_tilt * amt, 40.0));

  // the zoom that keeps every pose inside the picture
  float zoom = 1.0 + u_crop * 0.01;
  if (u_autocrop > 0.5) {
    vec2 turn = min(vec2(roll), vec2(atan(half_.y, half_.x), atan(half_.x, half_.y)));
    vec2 reach = vec2(half_.x * cos(turn.x) + half_.y * sin(turn.x), half_.y * cos(turn.y) + half_.x * sin(turn.y));
    vec2 need = reach / ((1.0 - push) * max(half_ - travel, 0.2 * half_));
    zoom *= max(1.0, max(need.x, need.y) + sin(tilt) * (half_.x + half_.y) / focal);
  }

  float open = u_shutter / 360.0 / max(uFps, 1.0);                  // seconds the shutter is open
  float lead = open > 0.0 ? u_shift / 360.0 / max(uFps, 1.0) : 0.0; // seconds the shutter's middle is off the frame's moment
  float rowTime = uTime + lead + (0.5 - vUv.y) * u_rolling * 0.001; // the top row is read first

  // the poses across the shutter: 3 when it is short, more as it spans more of the shake (about 4 per cycle of the fastest part)
  float rate = u_speed * max(max(u_tremor > 0.0 ? 1.93 * u_tremorRate : 0.0, u_sway > 0.0 ? 2.17 * u_swayRate : 0.0),
                             max(u_jolts > 0.0 || u_beat > 0.0 ? 5.0 : 0.0, u_walk > 0.0 ? 3.0 * u_stepRate : 0.0));
  NK = open > 0.0 ? clamp(2 * int(ceil(open * rate * 2.0)) + 1, 3, 15) : 1;
  for (int j = 0; j < 15; j++) {
    if (j >= NK) break;
    pose(rowTime + (float(j) / float(max(NK - 1, 1)) - 0.5) * open, tmp);
    for (int i = 0; i < 6; i++) P[j * 6 + i] = tmp[i];
  }

  vec2 p = (vUv - 0.5) * size;
  // where this pixel looks in the picture at shutter position s (-1..1)
  #define LOOK(s, uv) { \
    float c[6]; \
    posture(s, c); \
    vec2 q = p / zoom; \
    q /= 1.0 + dot(q, vec2(c[4], c[5])) * sin(tilt) / focal; \
    float an = c[2] * roll; \
    q = mat2(cos(an), sin(an), -sin(an), cos(an)) * q / (1.0 + c[3] * push); \
    q -= vec2(c[0], c[1]) * travel; \
    uv = q / size + 0.5; \
  }

  // enough samples that the streak has no gaps
  int n = 1;
  bool spread = false;                                              // more are wanted than allowed: scatter them instead
  if (open > 0.0) {
    float streak = 0.0;
    vec2 prev;
    LOOK(-1.0, prev)
    for (int j = 1; j < 15; j++) {
      if (j >= NK) break;
      vec2 cur;
      LOOK(2.0 * float(j) / float(NK - 1) - 1.0, cur)
      streak += length((cur - prev) * uRes);
      prev = cur;
    }
    float want = ceil(streak / 1.5) + 1.0, most = clamp(floor(u_samples), 4.0, 256.0);
    n = int(clamp(want, 1.0, most));
    spread = want > most;
  }
  // a different offset in every pixel (interleaved gradient noise): what a cap leaves out shows as grain, not ghost copies
  float jit = spread ? fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) : 0.5;

  vec4 sum = vec4(0.0);
  for (int k = 0; k < 256; k++) {
    if (k >= n) break;
    vec2 uv;
    LOOK((float(k) + jit) / float(n) * 2.0 - 1.0, uv)
    float seen = 1.0;
    if (u_edges < 0.5) uv = 1.0 - abs(mod(uv, 2.0) - 1.0);
    else if (u_edges < 1.5) uv = clamp(uv, 0.0, 1.0);
    else {
      vec2 in_ = clamp(min(uv, 1.0 - uv) * uRes + 0.5, 0.0, 1.0);  // anti-aliased edge
      seen = in_.x * in_.y;
    }
    vec4 v = src(uv);
    float al = v.a * seen;
    sum += vec4(v.rgb * al, al);
  }
  sum /= float(n);
  outColor = vec4(sum.rgb / max(sum.a, 1e-4), sum.a);
}
