import type React from "react";
import { springTiming, TransitionSeries } from "@remotion/transitions";
import { slide } from "@remotion/transitions/slide";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { CUT, FILE } from "./DemoRecord";
import {
  Backdrop,
  BrowserWindow,
  C,
  Caption,
  clamp,
  Click,
  easeOut,
  FONT,
  ICON_AT,
  MONO,
  Popup,
  POPUP_AT,
  POPUP_ZOOM,
  TabCard,
} from "./parts";
import { setAttr, setText } from "./popup";

// Scene lengths in seconds; the composition length in Root.tsx is derived from them.
export const TRANSCRIPT_SCENES = [4.6, 4.6];

const POPUP_SPACE = 340 * POPUP_ZOOM + 24;
const VIEW = 372; // visible height of the settings popup, in popup pixels
// Scroll positions (popup pixels): the Transcripts switch, then the fields it reveals.
const AT_SWITCH = -300;
const AT_FIELDS = -490;
// Centre of the switch at AT_SWITCH, in frame coordinates.
const SWITCH = { x: 836, y: 366 };

/** Sample values a user would have typed: a key (shown as dots), their name, the result of the key check. */
const filled = (html: string) =>
  setText(
    setAttr(
      setAttr(html, "assemblyai-key", "value", "0000000000000000000000"),
      "owner-name",
      "value",
      "Alex Kim",
    ),
    "transcript-status",
    "Key accepted",
  );

/** 1. Between calls: open Settings, scroll to Transcripts, turn the switch on. */
const TurnOn: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const open = 0.5 * fps;
  const flip = 2.5 * fps;
  const drop = spring({
    frame: frame - open - 3,
    fps,
    config: { damping: 13, mass: 0.7 },
  });
  const on = spring({
    frame: frame - flip,
    fps,
    config: { damping: 200 },
    durationInFrames: 8,
  });
  const scroll = interpolate(
    frame,
    [1.3 * fps, 2 * fps, 3 * fps, 3.7 * fps],
    [0, AT_SWITCH, AT_SWITCH, AT_FIELDS],
    { ...clamp, easing: easeOut },
  );
  return (
    <AbsoluteFill>
      <BrowserWindow url="meet.google.com" icon="idle">
        <TabCard
          title="Before your next call"
          note="set it up once"
          clearRight={POPUP_SPACE}
        />
      </BrowserWindow>
      <div
        style={{
          ...POPUP_AT,
          width: 340,
          height: VIEW,
          overflow: "hidden",
          borderRadius: 12,
          background: C.paper,
          boxShadow:
            "0 22px 60px rgb(0 0 0 / .5), 0 0 0 1px rgb(255 255 255 / .1)",
          scale: interpolate(drop, [0, 1], [0.5, POPUP_ZOOM]),
          opacity: interpolate(drop, [0, 0.3], [0, 1], clamp),
        }}
      >
        <Popup
          id="settings-transcripts-off"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            translate: `0px ${scroll}px`,
            opacity: 1 - on,
          }}
        />
        <Popup
          id="settings-transcripts-on"
          patch={filled}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            translate: `0px ${scroll}px`,
            opacity: on,
          }}
        />
      </div>
      <Click at={open} x={ICON_AT.x} y={ICON_AT.y} />
      <Click
        at={flip}
        x={SWITCH.x}
        y={SWITCH.y}
        fromX={ICON_AT.x}
        fromY={ICON_AT.y + 40}
      />
      <Caption
        step={1}
        title="Turn on transcripts"
        note="your own AssemblyAI key"
      />
    </AbsoluteFill>
  );
};

const LINES: [string, string, string][] = [
  [
    "Alex Kim",
    "00:04",
    "Morning. Two things today: the release date and the open bugs.",
  ],
  ["Maria Silva", "00:11", "The recorder is ready. I would ship on Thursday."],
  ["Jonas Lind", "00:19", "One bug is left on my side, I will close it today."],
  ["Alex Kim", "00:26", "Good. Then Thursday it is."],
  ["Maria Silva", "00:31", "I will write the release notes."],
];

/** 2. The Markdown transcript the extension saves next to the recording. */
const Transcript: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill>
      <div
        style={{
          position: "absolute",
          left: 64,
          right: 64,
          top: 44,
          bottom: 118,
          borderRadius: 20,
          padding: "26px 34px",
          background: `linear-gradient(170deg, ${C.paper} 0%, ${C.stone} 150%)`,
          color: C.ink,
          boxShadow: "0 30px 70px rgb(0 0 0 / .45)",
        }}
      >
        <div
          style={{
            font: `600 15px ${MONO}`,
            color: C.evergreen,
            marginBottom: 8,
          }}
        >
          {FILE}.md
        </div>
        <div style={{ font: `800 32px ${FONT}`, letterSpacing: "-0.02em" }}>
          Weekly Sync
        </div>
        <div
          style={{
            font: `400 17px ${FONT}`,
            color: C.inkSoft,
            margin: "4px 0 18px",
          }}
        >
          2026-12-12 14:05 · 48:12 · en
        </div>
        {LINES.map(([name, time, text], i) => {
          const row = spring({
            frame: frame - CUT * fps - i * 12,
            fps,
            config: { damping: 14, mass: 0.6 },
          });
          return (
            <div
              key={time}
              style={{
                font: `400 19px/1.4 ${FONT}`,
                marginBottom: 13,
                translate: `0px ${interpolate(row, [0, 1], [22, 0])}px`,
                opacity: interpolate(row, [0, 0.5], [0, 1], clamp),
              }}
            >
              <b>{name}</b>{" "}
              <span
                style={{
                  font: `15px ${MONO}`,
                  background: "rgb(0 100 87 / .12)",
                  color: C.evergreen,
                  borderRadius: 5,
                  padding: "2px 6px",
                }}
              >
                {time}
              </span>{" "}
              {text}
            </div>
          );
        })}
      </div>
      <Caption
        step={2}
        title="A transcript with names"
        note="next to each recording"
        delay={CUT * fps}
      />
    </AbsoluteFill>
  );
};

export const DemoTranscript: React.FC = () => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill style={{ fontFamily: FONT }}>
      <Backdrop />
      <TransitionSeries>
        <TransitionSeries.Sequence
          durationInFrames={TRANSCRIPT_SCENES[0] * fps}
          premountFor={fps}
        >
          <TurnOn />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={slide({ direction: "from-bottom" })}
          timing={springTiming({
            config: { damping: 200 },
            durationInFrames: Math.round(CUT * fps),
          })}
        />
        <TransitionSeries.Sequence
          durationInFrames={TRANSCRIPT_SCENES[1] * fps}
          premountFor={fps}
        >
          <Transcript />
        </TransitionSeries.Sequence>
      </TransitionSeries>
    </AbsoluteFill>
  );
};
