import React from "react";
import { Composition } from "remotion";
import { KoranKinetik } from "./koran/KoranKinetik";
import { KORAN_COMPOSITION } from "./styles/registry";
import { FPS, HEIGHT, WIDTH, cueTotalFrames, type EpisodeProps } from "./types";

const sample: EpisodeProps = {
  title: "Preview",
  lines: [
    {
      index: 0,
      beat: "hook",
      speaker: "ocu",
      text: "",
      subtitle: "A sample line from Ocu, calm and deadpan.",
      expression: "deadpan",
      on_screen_text: "CONTOH",
      hasAudio: false,
      audio: null,
      frames: 90,
      envelope: [],
    },
    {
      index: 1,
      beat: "counter",
      speaker: "uco",
      text: "",
      subtitle: "And Uco, loud and angry about it!",
      expression: "angry",
      hasAudio: false,
      audio: null,
      frames: 90,
      envelope: [],
    },
    {
      index: 2,
      beat: "concession",
      speaker: "uco",
      text: "",
      subtitle: "Dammit, that actually makes sense. Don't tell him.",
      expression: "thinking",
      thought_bubble: true,
      hasAudio: false,
      audio: null,
      frames: 90,
      envelope: [],
    },
    {
      index: 3,
      beat: "button",
      speaker: "ocu",
      text: "",
      subtitle: "Extra ice. The dose has to be right.",
      expression: "deadpan",
      on_screen_text: "Tulis di komen.",
      hasAudio: false,
      audio: null,
      frames: 60,
      envelope: [],
    },
  ],
};

// The one composition: Koran Kinetik. Its `theme` prop picks the newsprint ("paper") or the Diagram Taktis dark grid.
export function Root() {
  return (
    <Composition
      id={KORAN_COMPOSITION}
      component={KoranKinetik}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
      durationInFrames={300}
      defaultProps={{ ...sample, reducedMotion: false, theme: "paper" as const }}
      calculateMetadata={({ props }) => ({ durationInFrames: cueTotalFrames(props.lines, props.direction) })}
    />
  );
}
