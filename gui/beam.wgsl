// OpenCode Workbench: animated glowing border around the working frame.
// Params (packed by gui/beam.ts): 0..31 = up to 8 RGBA palette colors,
// 32 = palette count, 33 = speed (0.25..2), 34 = thickness (0.25..2).

const BEAM_PI: f32 = 3.14159265359;
const BEAM_INSET: f32 = 3.0;

fn beam_palette_color(index: u32) -> vec4<f32> {
    let k = index * 4u;
    return vec4<f32>(rune_param(k), rune_param(k + 1u), rune_param(k + 2u), rune_param(k + 3u));
}

fn beam_sample_palette(t: f32) -> vec4<f32> {
    let count = u32(rune_param(32u));
    if (count <= 1u) {
        return beam_palette_color(0u);
    }
    let x = clamp(t, 0.0, 1.0) * f32(count - 1u);
    let i = min(u32(floor(x)), count - 2u);
    return mix(beam_palette_color(i), beam_palette_color(i + 1u), x - f32(i));
}

fn beam_sd_rounded_box(p: vec2<f32>, hs: vec2<f32>, r: f32) -> f32 {
    let q = abs(p) - (hs - vec2<f32>(r));
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn beam_perimeter_param(p: vec2<f32>, hs: vec2<f32>, r: f32) -> f32 {
    let ih = hs - vec2<f32>(r);
    let q = BEAM_PI * r * 0.5;
    let total = 4.0 * (hs.x + hs.y) + (BEAM_PI - 4.0) * (2.0 * r);
    let base_bl = ih.y + q + 2.0 * ih.x;
    let base_l = base_bl + q;
    let base_tl = base_l + 2.0 * ih.y;
    let base_tr = base_tl + q + 2.0 * ih.x;
    let ap = abs(p);
    var s: f32;
    if (ap.x > ih.x && ap.y > ih.y) {
        let v = ap - ih;
        let ang = atan2(v.y, v.x);
        if (p.x >= 0.0 && p.y >= 0.0) {
            s = ih.y + r * ang;
        } else if (p.x < 0.0 && p.y >= 0.0) {
            s = base_bl + r * (BEAM_PI * 0.5 - ang);
        } else if (p.x < 0.0) {
            s = base_tl + r * ang;
        } else {
            s = base_tr + r * (BEAM_PI * 0.5 - ang);
        }
    } else if ((hs.x - ap.x) < (hs.y - ap.y)) {
        if (p.x >= 0.0) {
            s = select(total + p.y, p.y, p.y >= 0.0);
        } else {
            s = base_l + (ih.y - p.y);
        }
    } else {
        if (p.y >= 0.0) {
            s = ih.y + q + (ih.x - p.x);
        } else {
            s = base_tl + q + (p.x + ih.x);
        }
    }
    return fract(s / max(total, 0.001));
}

fn beam_boundary_point(s_in: f32, hs: vec2<f32>, r: f32) -> vec2<f32> {
    let ih = hs - vec2<f32>(r);
    let q = BEAM_PI * r * 0.5;
    let total = 4.0 * (hs.x + hs.y) + (BEAM_PI - 4.0) * (2.0 * r);
    let rr = max(r, 0.001);
    var s = s_in - total * floor(s_in / max(total, 0.001));
    var l = ih.y;
    if (s < l) {
        return vec2<f32>(hs.x, s);
    }
    s -= l;
    l = q;
    if (s < l) {
        let a = s / rr;
        return vec2<f32>(ih.x, ih.y) + r * vec2<f32>(cos(a), sin(a));
    }
    s -= l;
    l = 2.0 * ih.x;
    if (s < l) {
        return vec2<f32>(ih.x - s, hs.y);
    }
    s -= l;
    l = q;
    if (s < l) {
        let a = BEAM_PI * 0.5 + s / rr;
        return vec2<f32>(-ih.x, ih.y) + r * vec2<f32>(cos(a), sin(a));
    }
    s -= l;
    l = 2.0 * ih.y;
    if (s < l) {
        return vec2<f32>(-hs.x, ih.y - s);
    }
    s -= l;
    l = q;
    if (s < l) {
        let a = BEAM_PI + s / rr;
        return vec2<f32>(-ih.x, -ih.y) + r * vec2<f32>(cos(a), sin(a));
    }
    s -= l;
    l = 2.0 * ih.x;
    if (s < l) {
        return vec2<f32>(-ih.x + s, -hs.y);
    }
    s -= l;
    l = q;
    if (s < l) {
        let a = BEAM_PI * 1.5 + s / rr;
        return vec2<f32>(ih.x, -ih.y) + r * vec2<f32>(cos(a), sin(a));
    }
    s -= l;
    return vec2<f32>(hs.x, -ih.y + s);
}

const BEAM_BLOB_SAMPLES: f32 = 24.0;
fn beam_orbit_blobs(p: vec2<f32>, abs_sd: f32, hs: vec2<f32>, r: f32, sigma_base: f32, phase: f32, arc: f32) -> vec4<f32> {
    let total = 4.0 * (hs.x + hs.y) + (BEAM_PI - 4.0) * (2.0 * r);
    let delta = arc * total / BEAM_BLOB_SAMPLES;
    let sigma_n = max(sigma_base, 0.5);
    let sigma_t = max(sigma_n, 0.72 * delta);
    if (abs_sd > 3.0 * sigma_n) {
        return vec4<f32>(0.0);
    }
    let inv_2t2 = 0.5 / (sigma_t * sigma_t);
    let inv_2n2 = 0.5 / (sigma_n * sigma_n);
    let norm = delta / (sigma_t * 2.50663);
    let start = 1.0 - arc;
    var acc = vec4<f32>(0.0);
    let dn2 = abs_sd * abs_sd;
    for (var k: u32 = 0u; k < 24u; k = k + 1u) {
        let t = (f32(k) + 0.5) / BEAM_BLOB_SAMPLES;
        let sp = fract(start + t * arc + phase);
        let pt = beam_boundary_point(sp * total, hs, r);
        let dv = p - pt;
        let d2 = dot(dv, dv);
        let dt2 = max(0.0, d2 - dn2);
        let g = exp(-(dt2 * inv_2t2 + dn2 * inv_2n2));
        if (g < 0.003) {
            continue;
        }
        let bell = pow(max(sin(BEAM_PI * t), 0.0), 1.6);
        let c4 = beam_sample_palette(t);
        let v = g * norm * bell * clamp(c4.a, 0.0, 1.0);
        acc += vec4<f32>(c4.rgb * v, v);
    }
    return acc;
}

@fragment
fn fs_main(in: RuneShaderIn) -> @location(0) vec4<f32> {
    let size = max(u_rune.size, vec2<f32>(16.0));
    // Leave room for the session header, which is painted over the timeline.
    let top_inset = min(rune_param(35u), size.y * 0.25);
    let center_offset = vec2<f32>(0.0, top_inset * 0.5);
    let hs = size * 0.5 - vec2<f32>(BEAM_INSET) - center_offset;
    if (hs.x < 8.0 || hs.y < 8.0) {
        return rune_from_srgb(rune_sample_srgb(in.uv));
    }
    let radius = min(14.0, min(hs.x, hs.y));
    let p = (in.uv - vec2<f32>(0.5)) * size - center_offset;
    let sd = beam_sd_rounded_box(p, hs, radius);
    let pad = 8.0;
    if (sd > pad) {
        return rune_from_srgb(rune_sample_srgb(in.uv));
    }
    let thickness = clamp(rune_param(34u), 0.25, 2.0);
    // Everything the beam draws is gone by 27*thickness inside the frame (3 sigma of the widest orbit blob),
    // so the large interior skips the perimeter math and blob loop entirely.
    if (sd < -27.0 * thickness) {
        return rune_from_srgb(rune_sample_srgb(in.uv));
    }
    let content = rune_sample_srgb(in.uv);
    let speed = clamp(rune_param(33u), 0.25, 2.0);
    let luma = dot(content.rgb, vec3<f32>(0.299, 0.587, 0.114));
    let dark = 1.0 - smoothstep(0.25, 0.55, luma);
    let phase = fract(u_rune.time * speed / 2.8);
    let arc = 0.34;
    let glow = mix(9.0, 12.5, dark) * thickness;
    let dist_in = max(0.0, -sd);
    let outside_fade = min(max(pad - 0.4, 0.5), 4.4 * thickness);
    let outside_mask = 1.0 - smoothstep(0.0, outside_fade, max(0.0, sd));
    let inside_mask = 1.0 - smoothstep(-0.4 * thickness, min(pad, 2.4 * thickness), sd);
    var acc = vec4<f32>(0.0);
    let a_param = beam_perimeter_param(p, hs, radius);
    if (rune_param(36u) > 0.5) {
        // Breathe: a still ring of light that pulses softly instead of circling the frame.
        let pulse = 0.60 + 0.40 * sin(u_rune.time * speed * 2.2);
        let band = exp(-(sd * sd) / max(0.6 * thickness, 0.25));
        let halo = 0.28 * exp(-max(0.0, sd) / max(glow * 0.16, 0.25)) * outside_mask;
        let c4 = beam_sample_palette(fract(a_param / max(4.0 * (hs.x + hs.y), 1.0)));
        let w = (band + halo) * pulse * clamp(c4.a, 0.0, 1.0);
        acc += vec4<f32>(c4.rgb * w, w);
    } else {
    let tt = (fract(a_param - phase) - (1.0 - arc)) / arc;
    if (tt >= 0.0) {
        let t = clamp(tt, 0.0, 1.0);
        let profile = pow(max(sin(BEAM_PI * t), 0.0), 1.2);
        let crisp_boost = mix(1.12, 1.0, dark);
        let crisp_inner = 0.45 * thickness;
        let crisp_outer = max(crisp_inner + 0.55, 2.05 * thickness);
        let crisp = crisp_boost * (1.0 - smoothstep(crisp_inner, crisp_outer, abs(sd))) * (1.0 - smoothstep(-0.2 * thickness, max(0.75, 2.1 * thickness), sd));
        let halo_wt = mix(0.46, 0.62, dark);
        let halo = halo_wt * exp(-dist_in / max(glow * 0.14, 0.25)) * outside_mask;
        let c4 = beam_sample_palette(t);
        let w = (crisp + halo) * profile * clamp(c4.a, 0.0, 1.0);
        acc += vec4<f32>(c4.rgb * w, w);
    }
    let blobs = beam_orbit_blobs(p, abs(sd), hs, radius, max(glow, 0.001) * 0.72, phase, arc);
    let blob_gain = mix(0.32, 0.54, dark) * max(inside_mask, 0.24 * outside_mask);
    acc += blob_gain * blobs;
    }
    let total_w = acc.a;
    if (total_w <= 0.0001) {
        return rune_from_srgb(content);
    }
    let rgb = acc.rgb / total_w;
    let intensity = mix(0.90, 0.96, dark);
    let alpha = clamp(total_w * intensity, 0.0, 1.0);
    // The beam contributes its own opacity where the timeline background is transparent.
    let background_alpha = content.a * (1.0 - alpha);
    let output_alpha = alpha + background_alpha;
    let output_rgb = (rgb * alpha + content.rgb * background_alpha) / max(output_alpha, 0.000001);
    return rune_from_srgb(vec4<f32>(output_rgb, output_alpha));
}
