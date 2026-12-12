import type React from "react";
import {
  linearTiming,
  springTiming,
  TransitionSeries,
} from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import { wipe } from "@remotion/transitions/wipe";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  Backdrop,
  BrowserWindow,
  C,
  CallTiles,
  Caption,
  clamp,
  Click,
  FONT,
  ICON_AT,
  MONO,
  Popup,
  POPUP_AT,
  POPUP_ZOOM,
  TabCard,
} from "./parts";
import { setText } from "./popup";

export const FILE = "2026-12-12-1405-Weekly-Sync-meet-abc-defg-hij";
const MEET = "meet.google.com/abc-defg-hij";
const POPUP_SPACE = 340 * POPUP_ZOOM + 24;

// Scene lengths in seconds; the composition length in Root.tsx is derived from them.
export const RECORD_SCENES = [2.2, 5, 3, 3.8];
export const CUT = 0.6;

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (seconds: number) =>
  `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;

/** 1. Before the call: the extension is idle, the user joins. */
const Join: React.FC = () => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill>
      <BrowserWindow url="meet.google.com" icon="idle">
        <TabCard
          title="Weekly Sync"
          note="3 people are in this call"
          button="Join"
          pressedAt={1.1 * fps}
        />
      </BrowserWindow>
      <Click at={1.1 * fps} x={480} y={356} fromX={640} fromY={470} />
      <Caption step={1} title="Join a call" note="as usual" />
    </AbsoluteFill>
  );
};

/** 2. In the call: the icon is red; a click on it opens the popup, the timer runs. */
const Recording: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const click = 1.5 * fps;
  const drop = spring({
    frame: frame - click - 3,
    fps,
    config: { damping: 12, mass: 0.7 },
  });
  const seconds = 47 * 60 + 52 + Math.floor(frame / fps);
  return (
    <AbsoluteFill>
      <BrowserWindow url={MEET} icon="recording" pulse>
        <CallTiles clearRight={POPUP_SPACE} />
      </BrowserWindow>
      <Popup
        id="recording"
        patch={(html) =>
          setText(
            setText(html, "timer", clock(seconds)),
            "size-chip-text",
            "32 MB",
          )
        }
        style={{
          ...POPUP_AT,
          scale: interpolate(drop, [0, 1], [0.5, POPUP_ZOOM]),
          opacity: interpolate(drop, [0, 0.3], [0, 1], clamp),
        }}
      />
      <Click at={click} x={ICON_AT.x} y={ICON_AT.y} />
      <Caption
        step={2}
        title="It records by itself"
        note="no bot in the call"
        delay={CUT * fps}
      />
    </AbsoluteFill>
  );
};

/** 3. The call is over: the popup shows the saved file. */
const Saved: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const click = 1 * fps;
  const drop = spring({
    frame: frame - click - 3,
    fps,
    config: { damping: 12, mass: 0.7 },
  });
  return (
    <AbsoluteFill>
      <BrowserWindow url="meet.google.com" icon="idle">
        <TabCard
          title="You left the call"
          note="48 minutes"
          clearRight={POPUP_SPACE}
        />
      </BrowserWindow>
      <Popup
        id="saved"
        patch={(html) =>
          setText(
            setText(html, "file-name", `${FILE}-audio.webm`),
            "file-meta",
            "48 min · 32 MB · Downloads folder",
          )
        }
        style={{
          ...POPUP_AT,
          scale: interpolate(drop, [0, 1], [0.5, POPUP_ZOOM]),
          opacity: interpolate(drop, [0, 0.3], [0, 1], clamp),
        }}
      />
      <Click at={click} x={ICON_AT.x} y={ICON_AT.y} />
      <Caption
        step={3}
        title="Leave the call"
        note="the file is saved"
        delay={CUT * fps}
      />
    </AbsoluteFill>
  );
};

const FILES: [string, string, string][] = [
  [`${FILE}-`, "audio.webm", "stereo: you left, the others right"],
  [`${FILE}-`, "audio.json", "who spoke when, health report"],
  [`${FILE}.`, "md", "transcript, if you turn it on"],
];

/** 4. What is on disk afterwards. */
const Files: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill>
      <div
        style={{
          position: "absolute",
          left: 64,
          right: 64,
          top: 56,
          bottom: 124,
          borderRadius: 20,
          padding: "30px 34px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          background: `linear-gradient(170deg, ${C.paper} 0%, ${C.stone} 150%)`,
          color: C.ink,
          boxShadow: "0 30px 70px rgb(0 0 0 / .45)",
        }}
      >
        <div
          style={{
            font: `700 21px ${MONO}`,
            color: C.evergreen,
            marginBottom: 14,
          }}
        >
          ~/Downloads/MeetRec
        </div>
        {FILES.map(([base, ext, note], i) => {
          const row = spring({
            frame: frame - CUT * fps - i * 9,
            fps,
            config: { damping: 13, mass: 0.6 },
          });
          return (
            <div
              key={ext}
              style={{
                padding: "17px 0",
                borderTop: "2px solid rgb(0 100 87 / .16)",
                translate: `${interpolate(row, [0, 1], [70, 0])}px 0px`,
                opacity: interpolate(row, [0, 0.5], [0, 1], clamp),
              }}
            >
              <div style={{ font: `500 19px ${MONO}`, color: C.ink }}>
                {base}
                <span style={{ color: C.evergreen, fontWeight: 800 }}>
                  {ext}
                </span>
              </div>
              <div
                style={{
                  font: `400 19px ${FONT}`,
                  color: C.inkSoft,
                  marginTop: 4,
                }}
              >
                {note}
              </div>
            </div>
          );
        })}
      </div>
      <Caption step={4} title="Your files, on your disk" delay={CUT * fps} />
    </AbsoluteFill>
  );
};

export const DemoRecord: React.FC = () => {
  const { fps } = useVideoConfig();
  const cut = Math.round(CUT * fps);
  return (
    <AbsoluteFill style={{ fontFamily: FONT }}>
      <Backdrop />
      <TransitionSeries>
        <TransitionSeries.Sequence
          durationInFrames={RECORD_SCENES[0] * fps}
          premountFor={fps}
        >
          <Join />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={slide({ direction: "from-right" })}
          timing={springTiming({
            config: { damping: 200 },
            durationInFrames: cut,
          })}
        />
        <TransitionSeries.Sequence
          durationInFrames={RECORD_SCENES[1] * fps}
          premountFor={fps}
        >
          <Recording />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={wipe({ direction: "from-left" })}
          timing={linearTiming({ durationInFrames: cut })}
        />
        <TransitionSeries.Sequence
          durationInFrames={RECORD_SCENES[2] * fps}
          premountFor={fps}
        >
          <Saved />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={fade()}
          timing={linearTiming({ durationInFrames: cut })}
        />
        <TransitionSeries.Sequence
          durationInFrames={RECORD_SCENES[3] * fps}
          premountFor={fps}
        >
          <Files />
        </TransitionSeries.Sequence>
      </TransitionSeries>
    </AbsoluteFill>
  );
};
