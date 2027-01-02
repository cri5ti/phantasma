// @name  Screen glare
// @desc  a room reflected in the glass of a screen, from the screen's face normal: window, lamp, haze, smudges and dust
// @param nx         number 0.25 -1 1 0.01 label="Normal X" group=Surface hint="which way the glass faces, in the camera's space: x = to the right. The three are kept as a direction (any length is fine). Key them as the camera moves or the screen turns"
// @param ny         number 0.12 -1 1 0.01 label="Normal Y" group=Surface hint="y = up"
// @param nz         number 0.95 -1 1 0.01 label="Normal Z" group=Surface hint="z = toward the camera: (0, 0, 1) is a screen facing the camera head-on"
// @param fov        number 30 2 120 0.5 label="Perspective" group=Surface hint="the angle the screen spans, seen from the camera, degrees: small = a far, flat view (the reflection is the same everywhere), large = a close, wide one (it changes across the glass)"
// @param reflect    number 0.5 0 1 0.01 label="Reflectivity" group=Glass hint="0 = anti-reflective glass, 0.5 = plain glass (4 % straight on, and more at a grazing angle), 1 = glossy"
// @param rough      number 0.2 0 1 0.01 label="Diffusion" group=Glass hint="0 = a mirror: the window's bars and edges are sharp. 1 = a matte coating: the room is a soft glow"
// @param bright     number 10 0 30 0.1 label="Room brightness" group=Glass hint="how bright the room is next to the screen: a window is many times brighter than a monitor"
// @param smudge     number 0.4 0 1 0.01 label="Smudges" group=Glass hint="fingerprints and wipe marks that scatter the light, so they show where the reflection falls"
// @param smudgeSize number 1 0.25 4 0.05 label="Smudge size" group=Glass
// @param glints     number 0.35 0 1 0.01 label="Dust" group=Glass hint="specks and scratches that catch the light of the window and the lamp"
// @param glintSize  number 1 0.3 4 0.05 label="Dust size" group=Glass hint="1 = specks of 1–2 px at 1080p"
// @param twinkle    number 0.4 0 1 0.01 label="Twinkle" group=Glass hint="how much each speck flickers"
// @param win        number 1 0 3 0.01 label="Window" group=Window hint="brightness of the window"
// @param winAz       number 28 -90 90 1 label="Direction" group=Window hint="where the window is, seen from the screen: degrees to the right of straight behind the camera"
// @param winEl       number 14 -30 80 1 label="Height" group=Window hint="degrees above the camera's level"
// @param winW       number 46 5 160 1 label="Width" group=Window hint="the window's width, degrees as seen from the screen"
// @param winH       number 58 5 160 1 label="Height of window" group=Window hint="degrees"
// @param panesX     int    3 1 8 label="Panes across" group=Window
// @param panesY     int    2 1 8 label="Panes high" group=Window
// @param bar        number 0.08 0 0.4 0.01 label="Bar thickness" group=Window hint="the frame between the panes, as a fraction of a pane"
// @param lamp       number 0.5 0 3 0.01 label="Lamp" group=Lamp hint="brightness of a small round light (a lamp, a ceiling light)"
// @param lampAz     number -35 -90 90 1 label="Direction" group=Lamp
// @param lampEl     number 35 -30 85 1 label="Height" group=Lamp
// @param lampSize   number 5 0.5 40 0.5 label="Size" group=Lamp hint="degrees across"
// @param lampColor  color  #ffd9a8 label="Lamp colour" group=Lamp
// @param room       number 0.08 0 1 0.01 label="Walls and ceiling" group=Room hint="the dim light of the rest of the room: a veil over the whole glass, stronger when it faces up"
// @param tint       color  #eaf2ff label="Window colour" group=Room hint="a cool sky, a warm sunset"
// @param keep       bool   true label="Only on the picture" group=Room hint="off: the glare also lights transparent parts of the clip, as glass in front of what is behind"

vec3 dirOf(float az, float el) {
  az = radians(az); el = radians(el);
  return vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el));      // x right, y up, z toward the camera
}

// the room seen along direction r (camera space), blurred by `rough` (0 = a mirror)
vec3 roomAt(vec3 r, float rough) {
  float soft = radians(mix(0.4, 32.0, rough * rough));            // how soft the edges are, radians

  // the window: a rectangle in longitude / latitude around its direction, with panes
  vec3 L = dirOf(u_winAz, u_winEl);
  vec3 Lx = normalize(cross(vec3(0.0, 1.0, 0.0), L)), Ly = cross(L, Lx);
  float lon = atan(dot(r, Lx), dot(r, L)), lat = asin(clamp(dot(r, Ly), -1.0, 1.0));
  float hw = radians(u_winW) * 0.5, hh = radians(u_winH) * 0.5;
  float inside = smoothstep(hw + soft, hw - soft, abs(lon)) * smoothstep(hh + soft, hh - soft, abs(lat));
  vec2 panes = vec2(u_panesX, u_panesY);
  vec2 pane = (vec2(lon / hw, lat / hh) * 0.5 + 0.5) * panes;
  vec2 bd = abs(fract(pane) - 0.5) * 2.0;                         // 0 pane centre … 1 pane edge
  vec2 sb = soft / vec2(hw, hh) * panes;                          // softness in the same units
  vec2 barAt = smoothstep(1.0 - u_bar - sb, 1.0 - u_bar + sb, bd);
  float bars = max(barAt.x, barAt.y);
  // a very blurred window has no bars, only their average
  float seen = mix(1.0 - bars, pow(1.0 - u_bar, 2.0), smoothstep(0.35, 0.95, rough));
  float sky = mix(0.6, 1.15, clamp(lat / hh * 0.5 + 0.5, 0.0, 1.0));   // brighter toward the top of the sky
  vec3 col = u_tint.rgb * (u_win * inside * seen * sky);

  // the lamp: a disc with a faint halo
  vec3 Ll = normalize(dirOf(u_lampAz, u_lampEl));
  float ang = acos(clamp(dot(r, Ll), -1.0, 1.0));
  float sz = radians(u_lampSize) * 0.5;
  float disc = smoothstep(sz + soft, max(sz - soft, 0.0), ang);
  float halo = 0.1 * exp(-pow(ang / (sz * 4.0 + soft), 2.0));
  col += u_lampColor.rgb * (u_lamp * (disc + halo));

  // walls and ceiling: dim, a little brighter overhead
  col += u_tint.rgb * (u_room * (0.35 + 0.65 * smoothstep(-0.2, 0.9, r.y)));
  return col;
}

void main() {
  vec4 base = src(vUv);
  float asp = uRes.x / uRes.y;

  // the glass: its normal, and the ray from the camera to each point of it
  vec3 N = vec3(u_nx, u_ny, u_nz);
  N = length(N) < 1e-3 ? vec3(0.0, 0.0, 1.0) : normalize(N);
  vec2 q = (vUv - 0.5) * 2.0;
  float tn = tan(radians(u_fov) * 0.5);
  vec3 v = normalize(vec3(q.x * tn, q.y * tn / asp, -1.0));
  float c = dot(-v, N);                                           // 1 = looking straight at it, 0 = edge-on
  vec3 r = reflect(v, N);

  // how much it reflects: Schlick's Fresnel, and nothing from a screen that turns its back
  float F0 = 0.08 * u_reflect;
  float fres = (F0 + (1.0 - F0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0)) * smoothstep(0.0, 0.1, c);

  vec3 E = roomAt(r, u_rough);
  vec3 W = roomAt(r, min(1.0, 0.4 + 1.4 * u_rough));              // the same, wider: what smudges and dust scatter

  // smudges: wipe marks and blotches, fixed to the picture
  float l = dot(q, vec2(0.8, 0.6)), d = dot(q, vec2(-0.6, 0.8));
  float streak = fbm(vec2(l * 2.0, d * 9.0) * u_smudgeSize + 5.0);
  float blotch = fbm(q * 2.6 * u_smudgeSize + 17.0);
  float sm = smoothstep(0.5, 0.74, 0.55 * streak + 0.45 * blotch) * (1.0 - 0.5 * u_rough);

  // dust: specks in a jittered grid, each flickering on its own; the odd one has a small cross
  float cell = max(4.0, 16.0 * uPx * u_glintSize);
  vec2 cuv = gl_FragCoord.xy / cell;
  vec2 id = floor(cuv), f = fract(cuv);
  float here = step(0.86, hash(id + 3.3));
  vec2 dd = f - vec2(0.2 + 0.6 * hash(id + 1.1), 0.2 + 0.6 * hash(id + 2.2));
  float speck = smoothstep(mix(0.05, 0.15, hash(id + 5.5)), 0.0, length(dd));
  float cross_ = smoothstep(0.02, 0.0, min(abs(dd.x), abs(dd.y))) * smoothstep(0.3, 0.0, max(abs(dd.x), abs(dd.y))) * step(0.9, hash(id + 6.6));
  float tw = mix(1.0, 0.25 + 1.3 * noise(vec2(hash(id) * 50.0, uTime * (2.0 + 7.0 * hash(id + 8.8)))), u_twinkle);

  float wl = luma(W);
  vec3 light = fres * u_bright * E                                  // the mirror image of the room
             + u_smudge * sm * 0.07 * u_bright * W                  // scattered by smudges (not limited by the glass's Fresnel)
             + u_glints * 2.2 * here * (speck + 0.6 * cross_) * tw * pow(wl, 0.8) * u_tint.rgb;
  vec3 add = 1.0 - exp(-light);                                     // a soft shoulder instead of a hard clip
  add += (hash(gl_FragCoord.xy) - 0.5) * (1.5 / 255.0) * step(0.002, luma(add));   // keeps the falloffs from banding

  float k8 = u_keep > 0.5 ? base.a : 1.0;
  vec3 pm = screenB(base.rgb * base.a, clamp(add, 0.0, 1.0) * k8);
  float al = u_keep > 0.5 ? base.a : max(base.a, max(add.r, max(add.g, add.b)));
  outColor = vec4(pm / max(al, 1e-4), al);
}
