// @name  Cloud text
// @desc  turns text into drifting cloud: soft billowing letters swaying on slow, smooth curves, wrapped in fog and wisps
// @mipmaps
// @param bend      number 26   0 200  0.5  group=Flow label="Sway" hint="how far the letters drift on the curves (stage px)"
// @param curve     number 560  80 2400 1   group=Flow label="Curve size" hint="length of the curves (stage px): bigger is smoother and wider"
// @param ripple    number 0.5  0 2 0.01    group=Flow hint="a slow wave rolling along the line, on top of the drift"
// @param flow      number 0.1  0 2 0.01    group=Flow label="Flow speed" hint="how fast the curves change"
// @param wind      number 16   -200 200 0.5 group=Flow hint="how fast the cloud drifts through the letters (stage px a second)"
// @param windAngle number 10   -180 180 1  group=Flow label="Wind direction" hint="the way the wisps trail: 0 = right, 90 = up"
// @param bass      number 0.4  0 6 0.05    group=Flow label="Bass boost" hint="the bass makes the sway bigger"
// @param soft      number 14   0 80 0.5    group=Cloud label="Softness" hint="blur of the letters' body (stage px)"
// @param billow    number 0.6  0 1.5 0.01  group=Cloud hint="how much puffs bulge out of and bite into the letters"
// @param puff      number 64   8 400 1     group=Cloud label="Puff size" hint="size of the cloud puffs (stage px)"
// @param feather   number 0.5  0.02 1 0.01 group=Cloud hint="softness of the puffs' edges"
// @param fog       number 0.45 0 1.5 0.01  group=Fog hint="haze spreading around the letters"
// @param fogSize   number 60   4 400 1     group=Fog label="Fog size" hint="how far the haze spreads (stage px)"
// @param wisps     number 0.5  0 2 0.01    group=Fog hint="streaks trailing down the wind"
// @param wispLen   number 110  0 600 1     group=Fog label="Wisp length" hint="stage px"
// @param tint      color  #ffffff          group=Look label="Light"
// @param shade     color  #8f9bb2          group=Look label="Shadow"
// @param shading   number 0.5  0 1 0.01    group=Look hint="lit tops, shadowed undersides"
// @param keep      number 0    0 1 0.01    group=Look label="Text colour" hint="0 = the Light and Shadow colours, 1 = the text's own colours"
// @param sharp     number 0.15 0 1 0.01    group=Look label="Crisp core" hint="keeps a little of the sharp letters, so the words stay readable"
// @param amount    number 1    0 1 0.01    group=Look label="Mix"

const float TAU = 6.2831853;

// stage px → picture uv
vec2 toUv(vec2 sp){ return sp * uPx / uRes; }

// the picture softened over a radius of r stage px: (rgb, alpha); rgb comes out roughly premultiplied (see colourOf)
vec4 blur(vec2 uv, float r){
  float rp = max(r * uPx, 0.5), lod = max(0.0, log2(rp * 0.6));
  vec4 acc = vec4(0.0);
  float sum = 0.0;
  for (int i = 0; i < 12; i++) {
    float f = (float(i) + 0.5) / 12.0, rr = sqrt(f) * rp, a = float(i) * 2.39996;
    float w = 1.0 - 0.6 * f;
    acc += textureLod(uSrc, uv + vec2(cos(a), sin(a)) * rr / uRes, lod) * w;
    sum += w;
  }
  return acc / sum;
}

// transparent pixels hold black, so a blurred straight-alpha picture divided by its alpha is the text's colour again
vec3 colourOf(vec4 b){ return clamp(b.rgb / max(b.a, 1e-3), 0.0, 1.0); }

void main(){
  vec2 p = vUv * uRes / uPx;                                   // stage px
  float ft = uTime * u_flow;
  float wa = radians(u_windAngle);
  vec2 wdir = vec2(cos(wa), sin(wa)), wperp = vec2(-wdir.y, wdir.x);
  float boost = 1.0 + u_bass * uBass;

  // 1. the flow: a slowly turning, domain-warped noise field the size of the curves, plus a wave rolling along the line
  vec2 q = p / u_curve;
  vec2 w1 = vec2(noise(q + vec2(0.0, ft)), noise(q + vec2(5.2, 1.3) - vec2(ft, 0.0)));
  vec2 q2 = q + 1.3 * w1 + vec2(0.7, -0.4) * ft;
  vec2 w2 = vec2(noise(q2 + vec2(1.7, 9.2)), noise(q2 + vec2(8.3, 2.8)));
  vec2 bend = (w2 - 0.5) * 3.0 * u_bend;
  bend.y += sin(TAU * (p.x / (u_curve * 1.7) - ft * 0.9) + 2.0 * w1.x) * u_ripple * u_bend;
  vec2 uv = vUv - toUv(bend * boost);

  // 2. the cloud's own texture: puffs carried by the wind, slowly reshaped by the flow
  vec2 wp = p - wdir * uTime * u_wind;
  vec2 c = wp / u_puff;
  // (fbm stays near 0.5: spread to about -1…1)
  float n1 = clamp((fbm(c + 0.8 * w1) - 0.5) * 3.5, -1.0, 1.0);
  float n2 = clamp((fbm(c * 0.45 + vec2(3.1, 7.7) + 0.5 * w2 + ft * 0.3) - 0.5) * 3.5, -1.0, 1.0);

  // 3. the body: letters softened, their edge pushed out and bitten in by the puffs, then cut softly
  vec4 body = blur(uv, u_soft);
  float reach = blur(uv, u_soft * 2.5 + u_puff * 0.25).a;      // puffs only grow where there is text nearby
  float dens = body.a + (0.45 * n1 + 0.2 * n2) * u_billow * smoothstep(0.0, 0.3, reach);
  float a = smoothstep(0.5 - u_feather * 0.5, 0.5 + u_feather * 0.5, dens);
  a *= clamp(0.8 + 0.3 * n2 + 0.15 * n1, 0.0, 1.0);            // thinner and thicker patches inside

  // 4. the fog: a patchy haze leaning downwind, and wisps — the text dragged along the wind, broken into streaks
  float haze = (1.0 - exp(-4.0 * blur(uv - toUv(wdir * u_fogSize * 0.35), u_fogSize).a)) * u_fog * (0.65 + 0.45 * n2);
  vec2 sc = vec2(dot(wp, wdir) / (u_puff * 3.5), dot(wp, wperp) / (u_puff * 0.6));
  float streak = smoothstep(0.4, 0.7, fbm(sc + w1));
  float wisp = 0.0;
  for (int i = 1; i <= 8; i++) {
    float k = float(i) / 8.0, rp = (u_soft + 4.0 + k * u_wispLen * 0.35) * uPx;
    wisp += textureLod(uSrc, uv - toUv(wdir * k * u_wispLen), log2(max(rp, 1.0))).a * (1.0 - 0.85 * k);
  }
  wisp = wisp / 4.175 * streak * u_wisps;
  float mist = clamp(haze + wisp, 0.0, 1.0);

  // 5. light: shadowed where there is more cloud above (a thick underside), lit at the tops and thin edges
  float above = blur(uv + toUv(vec2(0.0, u_soft * 1.2 + 4.0)), u_soft * 1.2 + 3.0).a;
  float shadow = clamp(smoothstep(0.15, 0.9, above) * (1.0 - 0.6 * (1.0 - a)) - 0.25 * n1, 0.0, 1.0) * u_shading;
  vec3 own = colourOf(body);
  vec3 lit = mix(u_tint.rgb, own, u_keep), dark = mix(u_shade.rgb, own * u_shade.rgb, u_keep);
  vec3 cloudCol = mix(lit, dark, shadow);
  vec3 mistCol = mix(lit, dark, 0.3 * u_shading);

  // cloud over mist (premultiplied), then a touch of the sharp letters
  vec3 pm = cloudCol * a + mistCol * mist * (1.0 - a);
  float al = a + mist * (1.0 - a);
  float s = u_sharp * textureLod(uSrc, uv, 0.0).a;
  pm = pm * (1.0 - s) + lit * s;
  al = al * (1.0 - s) + s;

  vec4 base = src(vUv);
  pm = mix(base.rgb * base.a, pm, u_amount);
  al = mix(base.a, al, u_amount);
  outColor = vec4(clamp(pm / max(al, 1e-4), 0.0, 1.0), al);
}
