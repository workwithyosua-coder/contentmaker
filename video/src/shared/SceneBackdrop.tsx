import React, { useState } from "react";
import { AbsoluteFill, Img } from "remotion";
import { assetSrc } from "../assets/src";
import { SCENE_BLUR_PX, SCENE_SCRIM, sceneScaleAt } from "../scenes";


// The episode's illustrated scene (public/scenes/<slug>.jpg) behind a Koran Kinetik beat: full-bleed 1080×1920 with
// object-fit cover at 1.06× (the illustrations' thin comic border crops off-frame), a slow Ken Burns drift to 1.10×
// across the beat, a 2.5 px depth-of-field blur and a warm paper scrim, so the cast, props, red callouts and subtitles
// stay crisp in front of it. A file that fails to load drops out and the paper texture underneath shows instead.

export function SceneBackdrop({ file, frame, duration, reduced }: { file: string; frame: number; duration: number; reduced: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = assetSrc(file);
  if (!src || failed) return null;
  const scale = reduced ? sceneScaleAt(0, duration) : sceneScaleAt(frame, duration);
  return (
    <AbsoluteFill data-scene-backdrop={file} style={{ overflow: "hidden" }}>
      <Img
        src={src}
        maxRetries={2}
        onError={() => setFailed(true)}
        style={{ width: 1080, height: 1920, objectFit: "cover", transform: `scale(${scale})`, transformOrigin: "50% 45%", filter: `blur(${SCENE_BLUR_PX}px)` }}
      />
      <AbsoluteFill style={{ backgroundColor: SCENE_SCRIM.color, opacity: SCENE_SCRIM.opacity }} />
    </AbsoluteFill>
  );
}
