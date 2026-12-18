import React, { useState } from "react";
import { Img, interpolate, spring, useVideoConfig } from "remotion";
import { propFile } from "../assets";
import { assetSrc } from "../assets/src";
import { brainChips, cardHeader, type BeatStat, type Overlay } from "../beats";
import { CATEGORY_ACCENT, type CardCategory } from "../conceptCards";
import { HEAVY, MONO, textWidth } from "../cast/CueShared";
import { pngPropByName } from "../props/library";
import { PROP_SHADOW, PROP_SPRING, type Box } from "./PropStage";
import { THOUGHT_TEXT, TAKEOVER_STEPS, badgeMaxScale, badgeRect, badgeScale, countUp, statCardText, takeoverTimeline } from "./motion";
export { statWrap } from "./motion";

// The open "visual stage" beside or above the speaker: floating kinetic text, callout labels on a PNG prop, explainer
// cards (wave / emulsion graph, brain / psychology badge) and the comic thought bubble. Canvas coordinates; the
// Director decides the boxes and keeps them inside the safe zone (x 60..940, y 250..1080).

const INK = "#141619";
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

export type StageInk = { line: string; fill: string; text: string; accent: string; hot: string; muted: string; glow?: string };
export const STAGE_INK: StageInk = { line: INK, fill: "#FFFFFF", text: INK, accent: "#FFE600", hot: "#D9381E", muted: "#7A7568" };

// ------------------------------------------------------------------ kinetic text
export { kineticHeight } from "./motion";

/**
 * 2–4 punchy words floating on the stage: a red stamp that slams in as the voice starts. The badge's exact box is
 * computed (motion.ts) and kept inside the safe margins (x 48..1032, y ≥ 96) on every frame, its entrance scale included.
 */
export function KineticText({ text, box, frame, reduced, align = "center", at = 10, instant = false }: { text: string; box: Box; frame: number; reduced: boolean; align?: "left" | "center" | "right"; /** frame the callout lands on (the voice onset) */ at?: number; /** the frame-1 hook anchor: full size from frame 0, no slam-in */ instant?: boolean }) {
  const r = badgeRect(text, box, align);
  const bob = reduced || instant ? 0 : Math.sin(frame / 16) * 4;
  const base: React.CSSProperties = {
    position: "absolute",
    left: r.x,
    top: r.y,
    width: r.w,
    height: r.h,
    boxSizing: "border-box",
    padding: "12px 20px 14px",
    fontFamily: HEAVY,
    fontWeight: 900,
    fontSize: r.size,
    lineHeight: 1.05,
    textAlign: align,
  };
  const slam = instant ? 1 : reduced ? (frame >= at ? 1 : 0) : badgeScale(frame, at, badgeMaxScale(r));
  if (!slam) return null;
  return (
    <div
      style={{
        ...base,
        background: "#D9381E",
        border: `6px solid ${INK}`,
        boxShadow: `9px 9px 0 ${INK}`,
        transform: `translateY(${bob}px) rotate(-4deg) scale(${slam})`,
        transformOrigin: "50% 50%",
        color: "#FFFFFF",
      }}
    >
      {r.lines.map((l, i) => (
        <div key={i} style={{ whiteSpace: "nowrap" }}>
          {l}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ PNG prop with callout labels
/** Where a PNG of aspect `a` (w/h) lands inside `box` with object-fit: contain. */
export function containRect(box: Box, a: number): Box {
  const w = Math.min(box.w, box.h * a);
  const h = w / a;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/**
 * An illustrated prop (public/props) that springs in and drifts, plus callout labels on its parts: a dot pops on the
 * part, a leader line draws out, then the label lands (staggered 10 frames apart).
 */
export function PngPropStage({ name, box, callouts, frame, reduced, tilt = 0, delay = 6, labels = "sides" }: { name: string; box: Box; callouts: string[]; frame: number; reduced: boolean; tilt?: number; delay?: number; labels?: LabelMode }) {
  const { fps } = useVideoConfig();
  const prop = pngPropByName(name);
  const src = assetSrc(propFile(name));
  const [failed, setFailed] = useState(false);
  // "below-left" / "below-right": labels stack under the prop inside its column (solo shots, so they never cover a
  // face); "sides": labels sit left or right of the prop, on the side their part is on (two-shots)
  const n = prop ? callouts.filter((id) => prop.parts.some((p) => p.id === id)).length : 0;
  const reserve = labels === "sides" || !n ? 0 : n * LABEL_STEP + 14;
  const rect = containRect({ ...box, h: Math.max(140, box.h - reserve) }, prop?.aspect ?? 1);
  // pops in on a snappy spring at `delay` (the keyword, synced with the pop sound), then floats ±4 px
  const pop = reduced ? 1 : spring({ frame: frame - delay, fps, config: PROP_SPRING });
  const driftY = reduced ? 0 : Math.sin((frame - delay) / 20) * 4;
  const driftR = reduced ? 0 : Math.sin(frame / 52) * 1.2;
  const k = STAGE_INK;
  return (
    <>
      <div
        style={{
          position: "absolute",
          left: rect.x,
          top: rect.y,
          width: rect.w,
          height: rect.h,
          transform: `translateY(${driftY}px) rotate(${tilt + driftR}deg) scale(${0.3 + 0.7 * pop})`,
          opacity: Math.min(1, pop * 2),
          transformOrigin: "50% 60%",
          filter: PROP_SHADOW,
        }}
      >
        {src && !failed && (
          // an uploaded prop that can't be loaded (expired link, deleted file) drops out instead of failing the render
          <Img src={src} maxRetries={2} onError={() => setFailed(true)} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
        )}
      </div>
      {prop && n > 0 && <Callouts rect={rect} col={box} mode={labels} ids={callouts} prop={prop} k={k} frame={frame - delay} reduced={reduced} driftY={driftY} />}
    </>
  );
}

export type LabelMode = "sides" | "below-left" | "below-right";
const LABEL_STEP = 62;

function Callouts({ rect, col, mode, ids, prop, k, frame, reduced, driftY }: { rect: Box; col: Box; mode: LabelMode; ids: string[]; prop: NonNullable<ReturnType<typeof pngPropByName>>; k: StageInk; frame: number; reduced: boolean; driftY: number }) {
  const size = 32;
  const parts = ids.map((id) => prop.parts.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const placed = parts.map((p, i) => {
    const ax = rect.x + p.x * rect.w;
    const ay = rect.y + p.y * rect.h + driftY;
    const w = textWidth(p.label, size) + 34;
    if (mode !== "sides") {
      // stacked under the prop, flush with the column's outer edge
      const lx = mode === "below-left" ? col.x : col.x + col.w - w;
      return { p, i, ax, ay, w, lx, ly: rect.y + rect.h + 14 + i * LABEL_STEP };
    }
    // on the side of the prop the part is on, inside the safe zone
    const left = p.x < 0.5;
    const lx = Math.min(940 - w, Math.max(60, left ? rect.x - 26 - w : rect.x + rect.w + 26));
    return { p, i, ax, ay, w, lx, ly: ay - 28 };
  });
  if (mode === "sides") {
    placed.sort((a, b) => a.ly - b.ly);
    for (let j = 1; j < placed.length; j++) placed[j].ly = Math.max(placed[j].ly, placed[j - 1].ly + LABEL_STEP);
  }
  return (
    <svg width={1080} height={1920} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }} aria-hidden>
      {/* all leaders first, then dots and labels on top, so a leader never crosses over another label */}
      {(["lines", "labels"] as const).map((layer) => (
        <g key={layer}>
          {placed.map(({ p, i, ax, ay, w, lx, ly }) => {
            // `frame` counts from the prop's entrance: labels follow 10 frames after it lands, 10 frames apart
            const t0 = 10 + i * 10;
            const dot = reduced ? 1 : interpolate(frame, [t0, t0 + 5], [0, 1], clamp);
            const draw = reduced ? 1 : interpolate(frame, [t0 + 3, t0 + 11], [0, 1], clamp);
            const lab = reduced ? 1 : interpolate(frame, [t0 + 9, t0 + 15], [0, 1], clamp);
            if (!dot) return null;
            // leader from the dot to the label (stacked labels: into the label's top, near its outer end)
            const below = mode !== "sides";
            const ex = below ? (mode === "below-left" ? lx + 18 : lx + w - 18) : lx + (lx + w / 2 < ax ? w : 0);
            const ey = below ? ly + 4 : ly + 28;
            if (layer === "lines") {
              return <line key={p.id} x1={ax} y1={ay} x2={ax + (ex - ax) * draw} y2={ay + (ey - ay) * draw} stroke={INK} strokeWidth={5} strokeLinecap="round" />;
            }
            return (
              <g key={p.id}>
                <circle cx={ax} cy={ay} r={11 * dot} fill={k.hot} stroke={INK} strokeWidth={4} />
                {lab > 0 && (
                  <g transform={`translate(${lx} ${ly + (1 - lab) * 14})`} opacity={lab}>
                    <rect width={w} height={56} rx={4} fill="#FFE600" stroke={INK} strokeWidth={5} />
                    <text x={w / 2} y={39} textAnchor="middle" fontFamily={HEAVY} fontWeight={900} fontSize={size} fill={INK}>
                      {p.label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}

// ------------------------------------------------------------------ explainer cards
/**
 * A card that springs in with a title bar, then keeps moving for the whole beat. With `graphic` (the line names a
 * concept) the graph's bars rise and its wave settles, or the brain pulses (with the named chemical floating up);
 * without, it is a clean text badge of the line's headline: no generic graph, no invented brain chemicals.
 */
export function ExplainerCard({ kind, title, graphic = false, category = "psychology", box, frame, reduced, duration = 90 }: { kind: Overlay; title: string; graphic?: boolean; category?: CardCategory; box: Box; frame: number; reduced: boolean; duration?: number }) {
  const { fps } = useVideoConfig();
  const k = STAGE_INK;
  const pop = reduced ? 1 : spring({ frame: frame - 8, fps, config: { mass: 0.6, damping: 12, stiffness: 190 } });
  if (pop <= 0.01) return null;
  const barH = 58;
  const full = cardHeader(kind, graphic ? title : "", graphic, category);
  // the title shrinks (30 down to 20 px) to fit beside the label (mono 24 px: ~16.4 px a letter with its spacing);
  // when it can't fit even at 20 px it is left out: the red stamp above already says it
  const titleRoom = box.w - 12 - 32 - 12 - full[0].length * 16.4;
  const fitted = full[1] ? Math.min(30, Math.floor((30 * titleRoom) / Math.max(1, textWidth(full[1], 30)))) : 30;
  const header = fitted >= 20 ? full : full.slice(0, 1);
  const titleSize = fitted;
  return (
    <div
      style={{
        position: "absolute",
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        boxSizing: "border-box",
        background: k.fill,
        border: `6px solid ${k.line}`,
        boxShadow: `10px 10px 0 ${INK}`,
        transform: `rotate(-2deg) scale(${0.7 + 0.3 * pop})`,
        opacity: Math.min(1, pop * 1.4),
        transformOrigin: "50% 50%",
        overflow: "hidden",
      }}
    >
      <div style={{ height: barH, display: "flex", alignItems: "center", gap: 12, padding: "0 16px", background: INK, borderBottom: `3px solid ${k.line}` }}>
        {header.map((t, i) =>
          i === 0 ? (
            <span key={t} data-card-label style={{ fontFamily: MONO, fontWeight: 700, fontSize: 24, color: "#FFE600", letterSpacing: 2, whiteSpace: "nowrap" }}>
              {t}
            </span>
          ) : (
            <span key={t} data-card-title style={{ fontFamily: HEAVY, fontWeight: 900, fontSize: titleSize, color: "#FFFFFF", whiteSpace: "nowrap" }}>
              {t}
            </span>
          ),
        )}
      </div>
      {graphic ? (
        <svg viewBox={`0 0 ${box.w} ${box.h - barH}`} width="100%" height={box.h - barH} aria-hidden style={{ display: "block" }}>
          {kind === "wave-graph" ? (
            <WaveGraph w={box.w} h={box.h - barH - 12} k={k} frame={frame} reduced={reduced} mid={Math.max(30, duration / 2)} />
          ) : category === "psychology" ? (
            <BrainBadge w={box.w} h={box.h - barH - 12} frame={frame} reduced={reduced} mid={Math.max(30, duration / 2)} title={title} />
          ) : (
            <ConceptIcon category={category} w={box.w} h={box.h - barH - 12} frame={frame} reduced={reduced} mid={Math.max(30, duration / 2)} />
          )}
        </svg>
      ) : (
        // no concept to draw: the line's own headline as a clean badge
        <div data-card-badge style={{ height: box.h - barH, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 28px", boxSizing: "border-box", textAlign: "center", fontFamily: HEAVY, fontWeight: 900, fontSize: Math.min(76, Math.max(40, box.w / Math.max(6, title.length * 0.55))), lineHeight: 1.05, color: INK, textTransform: "uppercase" }}>
          {title}
        </div>
      )}
    </div>
  );
}

/** Two traces: a choppy "separate" line settling into one smooth "blended" wave as the beat goes on. */
function WaveGraph({ w, h, k, frame, reduced, mid: beatMid }: { w: number; h: number; k: StageInk; frame: number; reduced: boolean; mid: number }) {
  const pad = 26;
  const mid = h / 2 + 6;
  const amp = h * 0.28;
  const draw = reduced ? 1 : interpolate(frame, [14, 40], [0, 1], clamp);
  // the wave calms into one smooth blend by the beat's midpoint
  const settle = reduced ? 1 : interpolate(frame, [20, Math.max(40, beatMid)], [0, 1], clamp);
  // three bars behind the trace rise one after another, reaching full height at the midpoint, then breathe
  const bars = [0.42, 0.66, 0.92].map((target, i) => {
    const t0 = 16 + i * 8;
    const grow = reduced ? 1 : interpolate(frame, [t0, Math.max(t0 + 12, beatMid - (2 - i) * 4)], [0, 1], { ...clamp, easing: (x: number) => 1 - Math.pow(1 - x, 3) });
    const breathe = reduced || frame < beatMid ? 0 : Math.sin((frame - beatMid) / 9 + i) * 0.03;
    return { h: (h - 24) * target * grow * (1 + breathe), x: pad + 30 + i * ((w - 2 * pad - 60) / 3) };
  });
  const bw = (w - 2 * pad - 60) / 3 - 22;
  const phase = reduced ? 0 : frame / 7;
  const n = 48;
  const xs = Array.from({ length: n + 1 }, (_, i) => pad + ((w - 2 * pad) * i) / n);
  const visible = Math.max(2, Math.round((n + 1) * draw));
  const choppy = xs.slice(0, visible).map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)} ${(mid - amp * 0.9 * (i % 2 ? 1 : -0.6) * (1 - 0.7 * settle) * Math.sin(i * 1.7 + 1)).toFixed(1)}`).join(" ");
  const smooth = xs.slice(0, visible).map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)} ${(mid - amp * Math.sin((i / n) * Math.PI * 3 + phase) * (0.35 + 0.65 * settle)).toFixed(1)}`).join(" ");
  const axis = INK;
  return (
    <g>
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y={h - b.h} width={bw} height={b.h} fill="#FFE600" stroke={INK} strokeWidth={4} opacity={0.85} />
      ))}
      <line x1={pad} y1={mid} x2={w - pad} y2={mid} stroke={axis} strokeWidth={3} strokeDasharray="10 8" opacity={0.6} />
      <line x1={pad} y1={10} x2={pad} y2={h} stroke={axis} strokeWidth={4} />
      <path d={choppy} fill="none" stroke={k.hot} strokeWidth={5} strokeLinejoin="round" opacity={1 - 0.6 * settle} />
      <path d={smooth} fill="none" stroke="#2A6F7B" strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

/**
 * The concept card's icon for a non-psychology topic: bold ink outlines, one accent fill per category, no text or
 * numbers. finance: a coin stack and a blank receipt; data: rising bars with a trend arrow; health: a shield with a
 * pulse line; law_work: a balance scale over a briefcase; tech_scam: a warning triangle over a padlock. Each settles
 * in with a pop, then keeps a gentle beat-long motion (coins drop, bars grow, the pulse runs, the scale tips, the
 * warning blinks).
 */
function ConceptIcon({ category, w, h, frame, reduced, mid }: { category: Exclude<CardCategory, "psychology">; w: number; h: number; frame: number; reduced: boolean; mid: number }) {
  const r = Math.min(w * 0.3, h * 0.42);
  const cx = w / 2;
  const cy = h / 2 + 18;
  const fill = CATEGORY_ACCENT[category];
  const sw = 6;
  const grow = reduced ? 1 : interpolate(frame, [10, Math.max(24, mid)], [0, 1], { ...clamp, easing: (x: number) => 1 - Math.pow(1 - x, 3) });
  const wobble = reduced ? 0 : Math.sin(frame / 10);
  const common = { stroke: INK, strokeWidth: sw, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };
  let body: React.ReactNode = null;
  if (category === "finance") {
    // a blank receipt (plain lines, no numbers) behind a coin stack; coins drop in one by one
    const coins = [0, 1, 2, 3];
    body = (
      <g>
        <g transform={`rotate(${-8 + wobble * 2} ${-r * 0.45} 0)`}>
          <path d={`M${-r * 0.95} ${-r * 0.85} H${-r * 0.05} V${r * 0.7} l${-r * 0.15} ${r * 0.1} l${-r * 0.15} ${-r * 0.1} l${-r * 0.15} ${r * 0.1} l${-r * 0.15} ${-r * 0.1} l${-r * 0.15} ${r * 0.1} l${-r * 0.15} ${-r * 0.1} Z`} fill="#FFFFFF" {...common} />
          {[0, 1, 2, 3].map((i) => (
            <line key={i} x1={-r * 0.8} y1={-r * 0.6 + i * r * 0.32} x2={-r * (i % 2 ? 0.35 : 0.2)} y2={-r * 0.6 + i * r * 0.32} stroke={INK} strokeWidth={5} strokeLinecap="round" opacity={0.7} />
          ))}
        </g>
        {coins.map((i) => {
          const t = reduced ? 1 : interpolate(frame, [12 + i * 6, 22 + i * 6], [0, 1], { ...clamp, easing: (x: number) => 1 - Math.pow(1 - x, 2) });
          const y = r * 0.72 - i * r * 0.26 - (1 - t) * r * 1.2;
          return (
            <g key={i} opacity={t > 0 ? 1 : 0}>
              <rect x={r * 0.05} y={y - r * 0.16} width={r * 0.9} height={r * 0.24} rx={r * 0.12} fill={fill} {...common} />
              <ellipse cx={r * 0.5} cy={y - r * 0.16} rx={r * 0.45} ry={r * 0.12} fill={fill} {...common} />
            </g>
          );
        })}
      </g>
    );
  } else if (category === "data") {
    // three bars rising left to right, then a trend arrow over them
    const bars = [0.35, 0.6, 0.95];
    const arrow = reduced ? 1 : interpolate(frame, [Math.max(24, mid * 0.6), Math.max(34, mid)], [0, 1], clamp);
    body = (
      <g>
        <line x1={-r} y1={r * 0.85} x2={r} y2={r * 0.85} {...common} />
        {bars.map((b, i) => {
          const bh = r * 1.5 * b * grow * (1 + (reduced || frame < mid ? 0 : Math.sin((frame - mid) / 9 + i) * 0.03));
          return <rect key={i} x={-r * 0.85 + i * r * 0.62} y={r * 0.85 - bh} width={r * 0.42} height={bh} fill={fill} {...common} />;
        })}
        <g opacity={arrow}>
          <path d={`M${-r * 0.9} ${r * 0.1} L${-r * 0.2} ${-r * 0.3} L${r * 0.15} ${-r * 0.05} L${r * 0.85} ${-r * 0.75}`} fill="none" stroke="#D9381E" strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
          <path d={`M${r * 0.5} ${-r * 0.8} L${r * 0.92} ${-r * 0.82} L${r * 0.88} ${-r * 0.42}`} fill="none" stroke="#D9381E" strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>
    );
  } else if (category === "health") {
    // a shield with a heartbeat line that keeps running across it
    const run = reduced ? 1 : ((frame % 40) / 40) * 1.4;
    const pulse = `M${-r * 0.62} 0 H${-r * 0.25} L${-r * 0.12} ${-r * 0.35} L${r * 0.05} ${r * 0.32} L${r * 0.2} ${-r * 0.12} L${r * 0.28} 0 H${r * 0.62}`;
    body = (
      <g transform={`scale(${0.85 + 0.15 * grow})`}>
        <path d={`M0 ${-r} C${r * 0.45} ${-r * 0.75} ${r * 0.75} ${-r * 0.8} ${r * 0.85} ${-r * 0.8} C${r * 0.9} ${r * 0.1} ${r * 0.55} ${r * 0.7} 0 ${r} C${-r * 0.55} ${r * 0.7} ${-r * 0.9} ${r * 0.1} ${-r * 0.85} ${-r * 0.8} C${-r * 0.75} ${-r * 0.8} ${-r * 0.45} ${-r * 0.75} 0 ${-r} Z`} fill={fill} {...common} />
        <path d={pulse} fill="none" stroke="#FFFFFF" strokeWidth={16} strokeLinecap="round" strokeLinejoin="round" />
        <path d={pulse} fill="none" stroke={INK} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={reduced ? 0 : 1 - Math.min(1, run)} />
      </g>
    );
  } else if (category === "law_work") {
    // a balance scale that tips and settles, over a briefcase
    const tilt = reduced ? 0 : 10 * Math.sin(frame / 14) * (1 - 0.6 * grow);
    const pan = (side: -1 | 1) => {
      const x = side * r * 0.7;
      const y = -r * 0.45 + side * Math.tan((tilt * Math.PI) / 180) * r * 0.7;
      return (
        <g key={side}>
          <line x1={x} y1={y} x2={x - r * 0.22} y2={y + r * 0.4} stroke={INK} strokeWidth={4} />
          <line x1={x} y1={y} x2={x + r * 0.22} y2={y + r * 0.4} stroke={INK} strokeWidth={4} />
          <path d={`M${x - r * 0.3} ${y + r * 0.4} H${x + r * 0.3} A${r * 0.3} ${r * 0.18} 0 0 1 ${x - r * 0.3} ${y + r * 0.4} Z`} fill={fill} {...common} />
        </g>
      );
    };
    body = (
      <g>
        <rect x={-r * 0.55} y={r * 0.4} width={r * 1.1} height={r * 0.6} rx={r * 0.08} fill="#8B5E3C" {...common} />
        <path d={`M${-r * 0.2} ${r * 0.4} V${r * 0.28} H${r * 0.2} V${r * 0.4}`} fill="none" {...common} />
        <line x1={-r * 0.55} y1={r * 0.62} x2={r * 0.55} y2={r * 0.62} stroke={INK} strokeWidth={4} />
        <line x1={0} y1={-r * 0.85} x2={0} y2={r * 0.4} {...common} />
        <g transform={`rotate(${tilt})`}>
          <line x1={-r * 0.75} y1={-r * 0.45} x2={r * 0.75} y2={-r * 0.45} {...common} />
        </g>
        {pan(-1)}
        {pan(1)}
        <circle cx={0} cy={-r * 0.88} r={r * 0.1} fill={fill} {...common} />
      </g>
    );
  } else {
    // tech_scam: a padlock under a blinking warning triangle (an exclamation mark, no words)
    const blink = reduced ? 1 : frame % 30 < 20 ? 1 : 0.55;
    body = (
      <g>
        <path d={`M${-r * 0.32} ${r * 0.05} V${-r * 0.2} A${r * 0.32} ${r * 0.32} 0 0 1 ${r * 0.32} ${-r * 0.2} V${r * 0.05}`} fill="none" stroke={INK} strokeWidth={14} strokeLinecap="round" />
        <rect x={-r * 0.55} y={r * 0.05} width={r * 1.1} height={r * 0.85} rx={r * 0.12} fill="#E5E7EB" {...common} />
        <circle cx={0} cy={r * 0.4} r={r * 0.1} fill={INK} />
        <rect x={-r * 0.04} y={r * 0.42} width={r * 0.08} height={r * 0.25} fill={INK} />
        <g transform={`translate(${r * 0.55} ${-r * 0.45}) scale(${0.6 + 0.4 * grow})`} opacity={blink}>
          <path d={`M0 ${-r * 0.5} L${r * 0.5} ${r * 0.38} H${-r * 0.5} Z`} fill={fill} {...common} />
          <line x1={0} y1={-r * 0.2} x2={0} y2={r * 0.1} stroke={INK} strokeWidth={9} strokeLinecap="round" />
          <circle cx={0} cy={r * 0.24} r={6} fill={INK} />
        </g>
      </g>
    );
  }
  return (
    <g data-card-icon={category} transform={`translate(${cx} ${cy})`}>
      {body}
    </g>
  );
}

/** A brain icon with a pulsing glow and little spark lines. */
function BrainBadge({ w, h, frame, reduced, mid, title }: { w: number; h: number; frame: number; reduced: boolean; mid: number; title: string }) {
  const r = Math.min(w * 0.26, h * 0.36);
  const cx = w / 2;
  const cy = h / 2 + 22;
  // a heartbeat: two quick beats then a rest, getting stronger toward the beat's midpoint
  const strength = reduced ? 0 : 0.04 + 0.05 * interpolate(frame, [10, mid], [0, 1], clamp);
  const beatPhase = frame % 24;
  const pulse = reduced ? 1 : 1 + strength * (beatPhase < 4 ? Math.sin((beatPhase / 4) * Math.PI) : beatPhase >= 6 && beatPhase < 10 ? 0.6 * Math.sin(((beatPhase - 6) / 4) * Math.PI) : 0);
  const sparks = reduced ? 1 : interpolate(frame, [16, 26], [0, 1], clamp);
  const pink = "#F9A8D4";
  const stroke = INK;
  const lobes = [
    [-0.45, -0.35, 0.5],
    [0.05, -0.5, 0.52],
    [0.5, -0.25, 0.48],
    [-0.55, 0.2, 0.46],
    [0, 0.12, 0.52],
    [0.52, 0.25, 0.44],
  ];
  // chemical chips float up out of the brain, released one by one up to the midpoint
  const chems = brainChips(title);
  // each chip rises on its own side of the brain, kept inside the card
  const chipX = (c: string, i: number) => {
    const half = (c.length * 21 + 28) / 2;
    return Math.min(w - half - 8, Math.max(half + 8, cx + (i ? 1 : -1) * r * 0.9));
  };
  const chips = reduced
    ? chems.map((c, i) => ({ c, y: cy - r * (1.1 - i * 0.5), x: chipX(c, i), o: 1 }))
    : chems.flatMap((c, i) => {
        const period = 44;
        const first = 14 + i * Math.max(8, (mid - 14) / 3);
        if (frame < first) return [];
        const t = ((frame - first) % period) / period;
        return [{ c, x: chipX(c, i) + Math.sin((frame + i * 20) / 8) * 5, y: cy - r * 0.3 - t * (cy - r * 0.3 - 26), o: t < 0.15 ? t / 0.15 : t > 0.75 ? (1 - t) / 0.25 : 1 }];
      });
  return (
    <g>
    <g transform={`translate(${cx} ${cy}) scale(${pulse})`}>
      {lobes.map(([x, y, s], i) => (
        <circle key={`o${i}`} cx={x * r} cy={y * r} r={s * r} fill={stroke} />
      ))}
      {lobes.map(([x, y, s], i) => (
        <circle key={`i${i}`} cx={x * r} cy={y * r} r={s * r - 6} fill={pink} />
      ))}
      <path d={`M0 ${-r * 0.85} C${-r * 0.1} ${-r * 0.4} ${r * 0.1} ${-r * 0.1} 0 ${r * 0.5}`} fill="none" stroke={stroke} strokeWidth={5} strokeLinecap="round" />
      <path d={`M${-r * 0.7} ${-r * 0.1} C${-r * 0.4} ${-r * 0.3} ${-r * 0.3} 0 ${-r * 0.15} ${-r * 0.2} M${r * 0.65} 0 C${r * 0.4} ${-r * 0.2} ${r * 0.35} ${r * 0.15} ${r * 0.15} ${r * 0.05}`} fill="none" stroke={stroke} strokeWidth={4} strokeLinecap="round" />
      <path d={`M${-r * 0.15} ${r * 0.62} L${-r * 0.1} ${r * 0.95} L${r * 0.12} ${r * 0.95} L${r * 0.12} ${r * 0.62}`} fill={pink} stroke={stroke} strokeWidth={5} strokeLinejoin="round" />
      {[0, 1, 2, 3, 4].map((i) => {
        const a = -Math.PI / 2 + (i - 2) * 0.55;
        const r0 = r * 1.15;
        const r1 = r0 + r * 0.3 * sparks;
        return <line key={i} x1={Math.cos(a) * r0} y1={Math.sin(a) * r0} x2={Math.cos(a) * r1} y2={Math.sin(a) * r1} stroke="#D9381E" strokeWidth={7} strokeLinecap="round" />;
      })}
    </g>
    {chips.map(({ c, x, y, o }) => (
      <g key={c} transform={`translate(${x} ${y})`} opacity={o}>
        <rect x={-c.length * 10.5 - 14} y={-22} width={c.length * 21 + 28} height={40} rx={20} fill="#FFE600" stroke={INK} strokeWidth={4} />
        <text y={10} textAnchor="middle" fontFamily={HEAVY} fontWeight={900} fontSize={26} fill={INK}>
          {c}
        </text>
      </g>
    ))}
    </g>
  );
}

// ------------------------------------------------------------------ thought bubble
/**
 * A comic thought cloud over `box`, with three puffs trailing to `toward` (the thinker's head) and the line's prop
 * inset inside, or, when the line has none, its 2–4 word thought caption in italics (never a bare "…").
 */
export function ThoughtBubble({
  box,
  toward,
  frame,
  reduced,
  caption,
  text,
  children,
}: {
  box: Box;
  toward: { x: number; y: number };
  frame: number;
  reduced: boolean;
  caption?: string | null;
  /** a text-only thought: the caption's lines at their fitted size (motion.ts textThoughtBubble) */
  text?: { size: number; lines: string[] } | null;
  children?: React.ReactNode;
}) {
  const { fps } = useVideoConfig();
  const pop = reduced ? 1 : spring({ frame: frame - 4, fps, config: { mass: 0.6, damping: 12, stiffness: 160 } });
  const bob = reduced ? 0 : Math.sin(frame / 14) * 5;
  const fill = "#FFFFFF";
  const stroke = INK;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const rx = box.w / 2;
  const ry = box.h / 2;
  // scalloped cloud: bumps around an ellipse
  const bumps = Array.from({ length: 11 }, (_, i) => {
    const a = (i / 11) * Math.PI * 2;
    return { x: cx + Math.cos(a) * rx * 0.8, y: cy + Math.sin(a) * ry * 0.78, r: Math.min(rx, ry) * (0.34 + (i % 3) * 0.05) };
  });
  // puffs from the bubble's edge toward the head
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  const len = Math.hypot(dx, dy) || 1;
  const ex = cx + (dx / len) * rx * 0.95;
  const ey = cy + (dy / len) * ry * 0.95;
  const puffs = [0.28, 0.55, 0.8].map((t, i) => ({ x: ex + (toward.x - ex) * t, y: ey + (toward.y - ey) * t, r: 26 - i * 7 }));
  const s = 0.4 + 0.6 * pop;
  return (
    <div style={{ position: "absolute", inset: 0, transform: `translateY(${bob}px)`, opacity: Math.min(1, pop * 1.5) }}>
      <svg width={1080} height={1920} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }} aria-hidden>
        <g transform={`translate(${cx} ${cy}) scale(${s}) translate(${-cx} ${-cy})`}>
          {puffs.map((p, i) => (
            <circle key={`p${i}`} cx={p.x} cy={p.y} r={p.r} fill={fill} stroke={stroke} strokeWidth={6} opacity={reduced ? 1 : interpolate(frame, [i * 3, i * 3 + 6], [0, 1], clamp)} />
          ))}
          {bumps.map((b, i) => (
            <circle key={`o${i}`} cx={b.x} cy={b.y} r={b.r + 6} fill={stroke} />
          ))}
          <ellipse cx={cx} cy={cy} rx={rx * 0.86 + 6} ry={ry * 0.84 + 6} fill={stroke} />
          {bumps.map((b, i) => (
            <circle key={`i${i}`} cx={b.x} cy={b.y} r={b.r} fill={fill} />
          ))}
          <ellipse cx={cx} cy={cy} rx={rx * 0.86} ry={ry * 0.84} fill={fill} />
        </g>
      </svg>
      {!children && text ? (
        // the caption fills the cloud: 56-46 px bold italic ink, 1-3 centred lines, scaled with the cloud's pop
        <div
          data-thought-caption
          data-size={text.size}
          style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", transform: `scale(${s})`, transformOrigin: `${cx - box.x}px ${cy - box.y}px` }}
        >
          {text.lines.map((l, i) => (
            <div key={i} style={{ fontFamily: HEAVY, fontWeight: 900, fontStyle: "italic", fontSize: text.size, lineHeight: THOUGHT_TEXT.lineHeight, color: stroke, textAlign: "center", whiteSpace: "nowrap" }}>
              {l}
            </div>
          ))}
        </div>
      ) : (
      <div style={{ position: "absolute", left: cx - rx * 0.62 * s, top: cy - ry * 0.6 * s, width: rx * 1.24 * s, height: ry * 1.2 * s, display: "flex", alignItems: "center", justifyContent: "center" }}>
        {children ?? (
          <span data-thought-caption style={{ fontFamily: HEAVY, fontWeight: 900, fontStyle: "italic", fontSize: Math.min(64, (rx * 1.1 * s) / Math.max(4, (caption ?? "HMM").length * 0.5)), lineHeight: 1.05, color: stroke, textAlign: "center", padding: "0 8px" }}>
            {caption ?? "HMM"}
          </span>
        )}
      </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ evidence takeover
/**
 * Evidence Takeover hero: a framed stage centre screen (70 % of the canvas width) that springs in as the voice starts
 * and pushes in slowly (1.00 → 1.05) for the whole beat. `children` draws the prop in canvas coordinates inside
 * `propBox`; the stat card (a bold headline over a subline) sits at the bottom of the frame, or fills it alone.
 */
export function EvidenceStage({
  hero,
  frame,
  duration,
  at,
  stat,
  reduced,
  children,
}: {
  hero: Box;
  frame: number;
  duration: number;
  at: number;
  stat: BeatStat | null;
  reduced: boolean;
  children?: (propBox: Box) => React.ReactNode;
}) {
  const { fps } = useVideoConfig();
  const pop = reduced ? 1 : spring({ frame: frame - at, fps, config: { mass: 0.55, damping: 11, stiffness: 210 } });
  const zoom = reduced ? 1 : interpolate(frame, [at, Math.max(at + 1, duration)], [1, 1.05], clamp);
  // staggered: the frame lands with the strip (0-6), the red card springs in over 4-12, the subline wipes on 12-18
  const tl = reduced ? { card: 1, sub: 1 } : takeoverTimeline(frame, at);
  const cardPop = reduced ? 1 : spring({ frame: frame - at - TAKEOVER_STEPS.card[0], fps, config: { mass: 0.5, damping: 9, stiffness: 230 } });
  // the number counts up over 0.6 s and pops as it locks; a progress underline runs for the rest of the beat
  const count = stat && !reduced ? countUp(stat.headline.toUpperCase(), frame, at) : null;
  const progress = interpolate(frame, [at, Math.max(at + 1, duration)], [0, 1], clamp);
  const pad = 26;
  const statH = stat ? (children ? 200 : hero.h - 2 * pad) : 0;
  const propBox: Box = { x: hero.x + pad, y: hero.y + pad, w: hero.w - 2 * pad, h: hero.h - 2 * pad - (stat ? statH + 18 : 0) };
  const statBox: Box = { x: hero.x + pad, y: hero.y + hero.h - pad - statH, w: hero.w - 2 * pad, h: statH };
  // the headline wraps (2 lines under a prop, 3 alone) rather than shrinking to one tiny line
  // headline 2 lines under a prop (3 alone), subline up to 3 lines, both shrunk until they fit the card's height
  const text = stat ? statCardText(stat, statBox.w - 48, statH - 32, Boolean(children)) : null;
  const head = text?.head ?? null;
  const sub = text?.sub ?? null;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        transform: `scale(${(0.6 + 0.4 * pop) * zoom})`,
        transformOrigin: `${hero.x + hero.w / 2}px ${hero.y + hero.h / 2}px`,
        opacity: Math.min(1, pop * 1.6),
      }}
    >
      <div
        style={{
          position: "absolute",
          left: hero.x,
          top: hero.y,
          width: hero.w,
          height: hero.h,
          boxSizing: "border-box",
          background: "#FFFDF6",
          // a slow halftone drift behind everything, so the frame is never a still slide
          backgroundImage: `radial-gradient(rgba(20,22,25,0.10) 2.2px, transparent 2.4px)`,
          backgroundSize: "22px 22px",
          backgroundPosition: reduced ? undefined : `${(frame * 0.6) % 22}px ${(frame * 0.35) % 22}px`,
          border: `8px solid ${INK}`,
          boxShadow: `14px 14px 0 ${INK}`,
          borderRadius: 6,
        }}
      />
      {children && propBox.h > 120 && children(propBox)}
      {stat && (
        <div
          style={{
            position: "absolute",
            left: statBox.x,
            top: statBox.y,
            width: statBox.w,
            height: statBox.h,
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            background: "#D9381E",
            border: `6px solid ${INK}`,
            color: "#FFFFFF",
            textAlign: "center",
            padding: "10px 20px",
            transform: `scale(${0.55 + 0.45 * cardPop})`,
            opacity: Math.min(1, tl.card * 2),
          }}
        >
          {head!.lines.map((l, i) => {
            // the line holding the number shows it counting, and pops when it locks
            const has = count?.final && l.includes(count.final);
            return (
              <div key={`h${i}`} data-stat-headline style={{ fontFamily: HEAVY, fontWeight: 900, fontSize: head!.size, lineHeight: 1.02, letterSpacing: 1, whiteSpace: "nowrap", transform: has ? `scale(${count!.scale})` : undefined }}>
                {has ? l.replace(count!.final!, count!.number!) : l}
              </div>
            );
          })}
          {sub && (
            // the subline wipes on left to right once the card has landed
            <div style={{ clipPath: `inset(0 ${(1 - tl.sub) * 100}% 0 0)`, display: "flex", flexDirection: "column", alignItems: "center" }}>
              {sub.lines.map((l, i) => (
                <div key={`s${i}`} style={{ fontFamily: HEAVY, fontWeight: 900, fontSize: sub.size, lineHeight: 1.08, letterSpacing: 0.5, whiteSpace: "nowrap", color: "#FFE600", marginTop: i ? 0 : 6 }}>
                  {l}
                </div>
              ))}
            </div>
          )}
          {/* editorial progress underline: runs across the card for the length of the beat */}
          {!reduced && <div style={{ position: "absolute", left: 0, bottom: 0, height: 8, width: `${progress * 100}%`, background: "#FFE600"}} />}
        </div>
      )}
    </div>
  );
}

