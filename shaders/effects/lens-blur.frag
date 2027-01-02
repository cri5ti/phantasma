// @name  Lens blur (depth of field)
// @desc  a real lens with a shallow depth of field: thin-lens blur from a depth source (ramp, zone, brightness or a depth map), shaped bokeh, cat's eye, swirl and fringing
// @mipmaps
// @tex   depth optional=yes label="Depth map" wrap=clamp
// @param focal      number 85 8 300 1 label="Focal length" group=Lens hint="mm. Longer = shallower depth of field and a bigger blur"
// @param fstop      number 1.4 0.7 32 0.1 label="Aperture (f/)" group=Lens hint="the f-number: small = wide open = a lot of blur, large = stopped down = almost everything sharp"
// @param sensor     number 36 6 70 0.5 label="Sensor width" group=Lens hint="mm. 36 = full frame, 24.9 = Super 35, 17.3 = Micro Four Thirds. A smaller sensor blurs less at the same picture"
// @param focus      number 2.5 0.2 200 0.05 label="Focus distance" group=Lens hint="metres from the camera to what is sharp. Key it for a rack focus. Ignored while Autofocus is on"
// @param blur       number 1 0 4 0.01 label="Blur amount" group=Lens hint="multiplies the whole blur, on top of the physics: 1 = what the lens gives, 0 = none"
// @param maxBlur    number 60 1 300 1 label="Largest blur" group=Lens hint="stage px: the radius the blur is not allowed to pass (a near object right at the lens would blur across the whole frame)"
// @param tol        number 0.5 0 10 0.05 label="Sharp tolerance" group=Lens hint="stage px of blur that still counts as sharp, so a thin slice around the focus stays crisp"
// @param af         bool   false label="Autofocus on a point" group=Focus hint="focus on whatever is at the point below instead of the Focus distance. Key the point to move focus from one subject to another"
// @param afX        number 0.5 0 1 0.005 label="Point X" group=Focus
// @param afY        number 0.5 0 1 0.005 label="Point Y" group=Focus hint="0 = bottom of the picture"
// @param afSize     number 0.03 0 0.3 0.005 label="Point size" group=Focus hint="picture heights: the depth is averaged over a small area so a speck of noise does not pull focus"
// @param source     select ramp options=ramp,zone,brightness,map label="Depth from" group=Depth hint="ramp: depth runs along a direction, like a floor going away. zone: depth changes with the distance from a point. brightness: the picture's own brightness is the depth (a quick cheat). map: a depth picture (white = near, as Depth Anything and MiDaS make them), picked in 'Depth map'"
// @param near       number 1 0.2 100 0.05 label="Nearest" group=Depth hint="metres: the distance that depth 0 stands for"
// @param far        number 30 0.5 500 0.5 label="Farthest" group=Depth hint="metres: the distance that depth 1 stands for"
// @param space      select linear options=linear,inverse label="Spacing" group=Depth hint="linear: depth is spread evenly in metres. inverse: evenly in 1/distance, which is how depth maps (disparity) are made: more steps close to the camera"
// @param depthA     number 0 0 1 0.01 label="Depth at start" group=Depth hint="the depth where the ramp starts, in the middle of the zone, or at the dark end of brightness and map"
// @param depthB     number 1 0 1 0.01 label="Depth at end" group=Depth hint="the depth where the ramp ends, at the edge of the zone, or at the bright end"
// @param curve      number 2 0.2 6 0.01 label="Depth curve" group=Depth hint="bends the way depth runs from start to end: above 1 keeps most of the picture near and pushes the far end away, below 1 the opposite"
// @param nearBright bool   true label="Bright = near" group=Depth hint="brightness and map: bright areas are close to the camera. Off: bright areas are far"
// @param rampAngle  number 90 -180 180 1 label="Direction" group=Ramp hint="degrees, the way depth increases: 90 = away toward the top of the picture (a floor), 0 = toward the right"
// @param rampPos    number 0 -1.5 1.5 0.01 label="Middle" group=Ramp hint="where along the direction the ramp is half way (picture heights from the centre)"
// @param rampLen    number 1 0.05 4 0.01 label="Length" group=Ramp hint="how far the ramp runs from start to end, in picture heights"
// @param cx         number 0.5 0 1 0.005 label="Centre X" group=Zone
// @param cy         number 0.5 0 1 0.005 label="Centre Y" group=Zone
// @param radius     number 0.5 0.02 2 0.01 label="Radius" group=Zone hint="picture heights: the depth reaches 'Depth at end' this far from the centre"
// @param ellipse    number 1 0.25 4 0.01 label="Width / height" group=Zone hint="above 1 = a wide zone, below 1 = a tall one"
// @param soft       number 1.5 0 6 0.05 label="Brightness softness" group=Picture hint="brightness depth only: blurs the picture before it is read as depth, so texture and grain do not turn into depth noise"
// @param blades     int    0 0 12 1 label="Blades" group=Bokeh hint="the aperture's shape: 0 = a round hole, 3 and up = that many straight blades"
// @param roundness  number 0.25 0 1 0.01 label="Blade roundness" group=Bokeh hint="0 = straight blades with sharp corners, 1 = rounded into a circle"
// @param rotate     number 0 -180 180 1 label="Rotate" group=Bokeh hint="degrees: turns the polygon"
// @param squeeze    number 1 1 3 0.01 label="Anamorphic squeeze" group=Bokeh hint="1 = round, above = bokeh stretched into tall ovals, like an anamorphic lens"
// @param profile    number 0 -1 1 0.01 label="Bokeh profile" group=Bokeh hint="how the light is spread inside a bokeh disc. -1 = soft in the middle and creamy, 0 = an even disc, +1 = a bright rim with a dim middle (soap bubble, spherical aberration)"
// @param hole       number 0 0 0.9 0.01 label="Donut hole" group=Bokeh hint="a dark middle in every bokeh disc, like a mirror (catadioptric) lens"
// @param catEye     number 0 0 1 0.01 label="Cat's eye" group=Bokeh hint="lens vignetting: toward the corners the bokeh is cut into lemon shapes, as on a fast lens wide open"
// @param swirl      number 0 -1 1 0.01 label="Swirl" group=Bokeh hint="the bokeh is stretched along circles around the centre (positive) or along rays out of it (negative), growing toward the corners: the swirly bokeh of old Petzval and Helios lenses"
// @param fringe     number 0 0 0.4 0.005 label="Colour fringing" group=Bokeh hint="axial chromatic aberration: bokeh in front of the focus gets a purple edge and behind it a green one"
// @param hlThresh   number 0.7 0 0.99 0.01 label="Highlight threshold" group=Highlights hint="how bright a point has to be to count as a light source and turn into a clear bokeh ball. Tiny lights (a few px) are smeared by Sample smoothing before they are measured: lower this, or lower the smoothing, to catch them"
// @param hlGain     number 12 0 60 0.1 label="Highlight gain" group=Highlights hint="how much more a bright point counts when blurred: 0 = plain blur, higher = bold bokeh balls. Needs bright spots: a clip of lamps, reflections or sun"
// @param linear     bool   true label="Blur in linear light" group=Highlights hint="averages in real light levels instead of the picture's gamma: brighter bokeh, more like a lens. Off is darker and softer"
// @param samples    int    64 8 192 1 label="Samples" group=Quality hint="taps per pixel: more is smoother and slower. 32 is a draft, 128 is clean"
// @param jitter     number 1 0 1 0.01 label="Noise dither" group=Quality hint="turns the sample pattern differently at each pixel, trading banding for fine grain. 0 shows the raw pattern"
// @param smooth     number 0.6 0 2 0.01 label="Sample smoothing" group=Quality hint="reads the taps from a blurred copy of the picture as the blur grows, which hides the gaps between them. 0 = exact but speckled"
// @param bleed      number 0.5 0 1 0.01 label="Foreground bleed" group=Quality hint="how far the blur of a near object spreads over sharp things behind it. 0 = off (cheapest; near objects keep a hard edge), 1 = as far as the lens could blur"
// @param view       select result options=result,depth,blur,focus label="Show" group=Output hint="result · depth (white = near) · blur (orange behind the focus, blue in front, green sharp) · focus (the sharp zone lit green)"
// @param amount     number 1 0 1 0.01 label="Amount" group=Output hint="mixes with the untouched picture"

const int MAXN = 192;

// ---------- depth: 0 … 1 across the range from "Depth at start" to "Depth at end" ----------
float depthRaw(vec2 uv) {
  int m = int(u_source + 0.5);
  float asp = uRes.x / uRes.y;
  if (m == 0) {                                          // ramp
    float a = radians(u_rampAngle);
    vec2 p = (uv - 0.5) * vec2(asp, 1.0);
    return clamp((dot(p, vec2(cos(a), sin(a))) - u_rampPos) / max(u_rampLen, 1e-3) + 0.5, 0.0, 1.0);
  }
  if (m == 1) {                                          // zone
    vec2 p = (uv - vec2(u_cx, u_cy)) * vec2(asp, 1.0);
    p.x /= u_ellipse;
    return clamp(length(p) / max(u_radius, 1e-3), 0.0, 1.0);
  }
  float v = 0.5;
  if (m == 2) v = luma(textureLod(uSrc, uv, u_soft).rgb);
  else if (t_depth_size.x > 0.0) v = luma(texture(t_depth, coverUV(uv, t_depth_size)).rgb);
  return u_nearBright > 0.5 ? 1.0 - v : v;
}
float depthN(vec2 uv) { return clamp(mix(u_depthA, u_depthB, pow(depthRaw(uv), u_curve)), 0.0, 1.0); }

float distOf(float t) {                                  // depth → metres
  float n = min(u_near, u_far), f = max(max(u_near, u_far), n + 0.01);
  return u_space > 0.5 ? 1.0 / mix(1.0 / n, 1.0 / f, t) : mix(n, f, t);
}

float focusDist() {
  if (u_af < 0.5) return u_focus;
  float asp = uRes.x / uRes.y;
  vec2 p = vec2(u_afX, u_afY), o = vec2(u_afSize / asp, u_afSize);
  return (distOf(depthN(p)) + distOf(depthN(p + vec2(o.x, 0.0))) + distOf(depthN(p - vec2(o.x, 0.0)))
        + distOf(depthN(p + vec2(0.0, o.y))) + distOf(depthN(p - vec2(0.0, o.y)))) * 0.2;
}

// ---------- thin lens: radius of the blur circle in picture px, + behind the focus, − in front ----------
float cocOf(float D, float S) {
  float f = u_focal;
  float Smm = max(S * 1000.0, f * 1.01);
  float diam = f * f / (u_fstop * (Smm - f)) * (D - S) / max(D, 1e-3);     // mm on the sensor
  float px = 0.5 * diam / u_sensor * uRes.x * u_blur;
  float a = max(abs(px) - u_tol * uPx, 0.0);
  return sign(px) * min(a, u_maxBlur * uPx);
}

// ---------- aperture shape ----------
float polyR(float th) {
  int n = int(u_blades + 0.5);
  if (n < 3) return 1.0;
  float sector = 6.2831853 / float(n);
  float x = mod(th, sector) - sector * 0.5;
  return mix(cos(sector * 0.5) / cos(x), 1.0, u_roundness);
}

vec3 toLin(vec3 c) { return u_linear > 0.5 ? pow(max(c, 0.0), vec3(2.2)) : c; }
vec3 toOut(vec3 c) { return u_linear > 0.5 ? pow(max(c, 0.0), vec3(1.0 / 2.2)) : c; }

void main() {
  vec4 c0 = src(vUv);
  float S = focusDist();
  float t0 = depthN(vUv), d0 = distOf(t0);
  float k0 = cocOf(d0, S), a0 = abs(k0);
  int vw = int(u_view + 0.5);

  if (vw == 1) { outColor = vec4(vec3(1.0 - t0), 1.0); return; }
  if (vw == 2) {
    float m = clamp(a0 / max(u_maxBlur * uPx * 0.5, 1.0), 0.0, 1.0);
    vec3 tint = k0 > 0.0 ? vec3(1.0, 0.5, 0.1) : vec3(0.1, 0.55, 1.0);
    vec3 col = a0 < max(1.0, u_tol * uPx) ? vec3(0.15, 0.9, 0.35) : tint * (0.35 + 0.65 * m);
    outColor = vec4(mix(vec3(luma(c0.rgb)) * 0.35, col, 0.6), c0.a);
    return;
  }
  if (vw == 3) {
    float f = 1.0 - smoothstep(0.5 * uPx, 3.0 * uPx, a0);
    outColor = vec4(mix(c0.rgb * 0.4, mix(c0.rgb, vec3(0.2, 1.0, 0.4), 0.3), f), c0.a);
    return;
  }

  // the biggest blur this depth range can make, to know how far a near object may spread over a sharp pixel
  float sceneMax = max(abs(cocOf(distOf(min(u_depthA, u_depthB)), S)), abs(cocOf(distOf(max(u_depthA, u_depthB)), S)));
  float R = max(a0, u_bleed * sceneMax);
  if (R < 0.6) { outColor = c0; return; }

  int N = int(u_samples + 0.5);
  float asp = uRes.x / uRes.y;
  vec2 ctr = (vUv - 0.5) * 2.0;                                      // −1 … 1 from the centre
  float cl = length(ctr);
  vec2 rad = cl > 1e-3 ? ctr / cl : vec2(1.0, 0.0);
  vec2 tng = vec2(-rad.y, rad.x);
  float sw = u_swirl * cl * 1.5, tf = exp(sw), rf = exp(-sw);        // tangential stretch / radial squash
  vec2 shift = ctr * u_catEye;
  float sl = length(shift);
  if (sl > 1.6) shift *= 1.6 / sl;
  float rot = radians(u_rotate);
  float sq = sqrt(u_squeeze);
  float turn = u_jitter * hash(gl_FragCoord.xy) * 6.2831853;
  float spacing = R * 1.8 / sqrt(float(N));
  float lod = clamp(log2(max(spacing, 1.0)) * u_smooth, 0.0, 6.0);

  // the pixel itself is one plain sample (no highlight weight: a bright speck must not stay sharp inside its own bokeh)
  vec4 acc = vec4(toLin(c0.rgb) * c0.a, c0.a);
  float ct = 1.0;

  for (int i = 0; i < MAXN; i++) {
    if (i >= N) break;
    float rho = sqrt((float(i) + 0.5) / float(N));
    float th = float(i) * 2.39996323 + turn;
    float rp = polyR(th - rot);
    vec2 u = rho * rp * vec2(cos(th), sin(th));                      // a point in the aperture, unit radius

    // how much light this part of the aperture lets through
    float w = rp * rp;                                               // even out the density the polygon squeezes
    w *= u_profile > 0.0 ? mix(1.0, 0.15 + 5.0 * pow(rho, 4.0), u_profile)
                         : mix(1.0, exp(-3.0 * rho * rho) + 0.05, -u_profile);
    if (u_hole > 0.001) w *= smoothstep(u_hole * 0.85, u_hole, rho);
    if (u_catEye > 0.001) w *= 1.0 - smoothstep(0.92, 1.0, length(u + shift));
    if (w < 1e-4) continue;

    vec2 off = u * R;
    off = rad * dot(off, rad) * rf + tng * dot(off, tng) * tf;
    off *= vec2(1.0 / sq, sq);
    vec2 suv = clamp(vUv + off / uRes, 0.0, 1.0);

    vec4 s = textureLod(uSrc, suv, lod);
    float ds = distOf(depthN(suv));
    float ks = cocOf(ds, S), cs = abs(ks);
    if (ds > d0) cs = min(cs, a0 * 2.0);                             // what is behind cannot blur over what is sharper
    float m = clamp(cs - rho * rp * R + 1.0, 0.0, 1.0);              // does this sample's blur reach me?

    if (u_fringe > 0.001) {
      float sg = ks < 0.0 ? -1.0 : 1.0;
      s.r = textureLod(uSrc, clamp(vUv + off * (1.0 + u_fringe * sg) / uRes, 0.0, 1.0), lod).r;
      s.b = textureLod(uSrc, clamp(vUv + off * (1.0 - u_fringe * sg) / uRes, 0.0, 1.0), lod).b;
    }
    float W = w * (1.0 + u_hlGain * smoothstep(u_hlThresh, 1.0, luma(s.rgb)));
    vec4 col = vec4(toLin(s.rgb) * s.a, s.a);
    acc += W * mix(acc / ct, col, m);
    ct += W;
  }

  vec4 r4 = acc / ct;
  vec4 res = vec4(toOut(r4.rgb / max(r4.a, 1e-4)), r4.a);
  outColor = mix(c0, res, u_amount);
}
