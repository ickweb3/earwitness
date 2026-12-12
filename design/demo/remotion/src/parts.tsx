import type React from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import iconIdle from "../../../icon/png/icon-idle-48.png";
import iconReady from "../../../icon/png/icon-ready-48.png";
import iconRecording from "../../../icon/png/icon-recording-48.png";
import { popupHtml, popupStyles, type Theme } from "./popup";

// Product palette (design/popup/popup.css): evergreen, mint, warm neutrals; red only for recording.
export const C = {
  ink: "#071613",
  deep: "#0b2a24",
  evergreen: "#006457",
  teal: "#17806e",
  mint: "#78e2c4",
  mintSoft: "#c4ffec",
  paper: "#f7f8f4",
  stone: "#dce4df",
  text: "#f2f8f4",
  muted: "#b6cac2",
  rec: "#b41c33",
  inkSoft: "#455953",
  sage: "#a8d8c2",
  windowBody: "#0a1f1a",
  windowBar: "#16352e",
  tileTop: "#1f4a40",
  tileBottom: "#12302a",
};
export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
export const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** 0 → 1 on a spring that starts at `delay` frames. */
export const useSpring = (delay = 0, damping = 14) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({
    frame: frame - delay,
    fps,
    config: { damping, mass: 0.7, stiffness: 120 },
  });
};

/**
 * Full-frame background shared by every composition: a multi-stop gradient,
 * geometric shapes that drift slowly, a dot grid, diagonal hatching and grain.
 */
// `bars={false}` leaves out the waveform bars and the tilted square (the banner has its logo and text there).
export const Backdrop: React.FC<{ bars?: boolean }> = ({
  bars: showBars = true,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const t = frame / fps;
  const bars = [0.35, 0.8, 0.5, 1, 0.6, 0.9, 0.4];
  return (
    <AbsoluteFill style={{ backgroundColor: C.ink, overflow: "hidden" }}>
      <style>{popupStyles}</style>
      {/* multi-stop gradient */}
      <AbsoluteFill
        style={{
          background: `linear-gradient(128deg, ${C.ink} 0%, ${C.deep} 16%, ${C.evergreen} 42%, ${C.teal} 64%, ${C.mint} 100%)`,
        }}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(${width * 0.55}px ${height * 0.7}px at 12% 8%, rgb(120 226 196 / .28) 0%, rgb(120 226 196 / .08) 45%, transparent 70%)`,
        }}
      />
      {/* quarter disc, bottom right */}
      <div
        style={{
          position: "absolute",
          right: -height * 0.32,
          bottom: -height * 0.42,
          width: height * 0.95,
          height: height * 0.95,
          borderRadius: "50%",
          background: `radial-gradient(circle at 30% 28%, ${C.mint} 0%, ${C.teal} 48%, ${C.evergreen} 100%)`,
          opacity: 0.55,
        }}
      />
      {/* rings, top right */}
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            right: -70 - i * 46,
            top: -90 - i * 46,
            width: 280 + i * 92,
            height: 280 + i * 92,
            borderRadius: "50%",
            border: `2px solid rgb(196 255 236 / ${0.34 - i * 0.09})`,
          }}
        />
      ))}
      {/* dot grid texture, left */}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: height * 0.34,
          width: width * 0.3,
          height: height * 0.46,
          backgroundImage:
            "radial-gradient(rgb(196 255 236 / .38) 1.6px, transparent 1.7px)",
          backgroundSize: "18px 18px",
          maskImage: `linear-gradient(90deg, ${C.ink} 0%, transparent 100%)`,
        }}
      />
      {/* diagonal hatching, top */}
      <div
        style={{
          position: "absolute",
          left: width * 0.34,
          top: -40,
          width: 300,
          height: 150,
          borderRadius: 22,
          rotate: "-8deg",
          background:
            "repeating-linear-gradient(135deg, rgb(196 255 236 / .2) 0 3px, transparent 3px 13px)",
        }}
      />
      {/* tilted square outline */}
      {showBars ? (
        <div
          style={{
            position: "absolute",
            left: width * 0.045,
            top: height * 0.07,
            width: 96,
            height: 96,
            borderRadius: 20,
            border: `3px solid ${C.mint}`,
            opacity: 0.5,
            rotate: `${18 + t * 7}deg`,
          }}
        />
      ) : null}
      {/* triangle */}
      {showBars ? (
        <svg
          aria-hidden="true"
          width="44"
          height="42"
          style={{
            position: "absolute",
            left: 8,
            top: height * 0.46,
            opacity: 0.8,
            rotate: `${-12 + Math.sin(t) * 8}deg`,
          }}
        >
          <path
            d="M22 4 L40 38 L4 38 Z"
            fill="none"
            stroke={C.mintSoft}
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
      {/* waveform bars: the product mark */}
      {showBars ? (
        <div
          style={{
            position: "absolute",
            right: 70,
            bottom: 26,
            display: "flex",
            alignItems: "center",
            gap: 7,
            height: 64,
            opacity: 0.85,
          }}
        >
          {bars.map((b, i) => (
            <div
              key={i}
              style={{
                width: 9,
                borderRadius: 5,
                background: C.mintSoft,
                height:
                  12 + 50 * b * (0.62 + 0.38 * Math.sin(t * 2.4 + i * 0.9)),
              }}
            />
          ))}
        </div>
      ) : null}
      {/* plus-sign pattern, right edge */}
      <svg
        aria-hidden="true"
        width="150"
        height="230"
        style={{
          position: "absolute",
          right: showBars ? -96 : 18,
          top: height * 0.36,
          opacity: 0.6,
        }}
      >
        {Array.from({ length: 24 }, (_, i) => {
          const x = 16 + (i % 4) * 36;
          const y = 16 + Math.floor(i / 4) * 36;
          return (
            <path
              key={i}
              d={`M${x - 6} ${y}h12M${x} ${y - 6}v12`}
              stroke={C.ink}
              strokeWidth="3"
              strokeLinecap="round"
            />
          );
        })}
      </svg>
      {/* zigzag */}
      <svg
        aria-hidden="true"
        width="260"
        height="40"
        style={{
          position: "absolute",
          left: showBars ? width * 0.62 : width * 0.3,
          bottom: showBars ? 38 : 8,
          width: showBars ? 150 : 260,
          opacity: 0.75,
          translate: `${Math.sin(t * 1.2) * 8}px 0px`,
        }}
      >
        <path
          d="M4 30 L28 8 L52 30 L76 8 L100 30 L124 8 L148 30 L172 8 L196 30 L220 8 L244 30"
          fill="none"
          stroke={C.mintSoft}
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {/* solid disc and half disc, left edge */}
      <div
        style={{
          position: "absolute",
          left: -46,
          top: height * 0.18,
          width: 92,
          height: 92,
          borderRadius: "50%",
          background: `linear-gradient(160deg, ${C.mintSoft}, ${C.mint} 55%, ${C.teal})`,
          translate: `0px ${Math.sin(t * 0.9) * 12}px`,
        }}
      />
      {/* floating confetti: squares, dots, a bar */}
      {[
        [0.27, 0.04, 14, 0],
        [0.71, 0.03, 10, 1],
        [0.93, 0.3, 16, 0],
        [0.965, 0.72, 12, 1],
        [0.5, 0.955, 12, 0],
        [0.015, 0.62, 10, 1],
      ].map(([x, y, size, round], i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            left: width * x,
            top: height * y + Math.sin(t * 1.4 + i * 1.7) * 9,
            width: size,
            height: size,
            borderRadius: round ? "50%" : 3,
            background: i % 2 ? C.paper : C.mintSoft,
            rotate: `${t * 30 + i * 40}deg`,
          }}
        />
      ))}
      {/* grain */}
      <svg
        aria-hidden="true"
        width={width}
        height={height}
        style={{
          position: "absolute",
          inset: 0,
          opacity: 0.34,
          mixBlendMode: "soft-light",
        }}
      >
        <filter id="grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.9"
            numOctaves="2"
            seed="7"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain)" />
      </svg>
    </AbsoluteFill>
  );
};

const ICONS = { idle: iconIdle, ready: iconReady, recording: iconRecording };

// Layout of the 960x600 demo frame.
export const WINDOW = { left: 64, right: 64, top: 44, bottom: 118, bar: 54 };
/** Centre of the toolbar icon, in frame coordinates. */
export const ICON_AT = {
  x: 960 - WINDOW.right - 14 - 21,
  y: WINDOW.top + WINDOW.bar / 2,
};

/** A generic browser window (not a copy of any product's interface). */
export const BrowserWindow: React.FC<{
  url: string;
  icon: keyof typeof ICONS;
  pulse?: boolean;
  children?: React.ReactNode;
}> = ({ url, icon, pulse = false, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ring = pulse ? (frame % fps) / fps : 0;
  return (
    <div
      style={{
        position: "absolute",
        left: WINDOW.left,
        right: WINDOW.right,
        top: WINDOW.top,
        bottom: WINDOW.bottom,
        borderRadius: 16,
        background: C.windowBody,
        boxShadow:
          "0 30px 70px rgb(0 0 0 / .45), 0 0 0 1px rgb(196 255 236 / .2)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          height: WINDOW.bar,
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "0 14px",
          background: C.windowBar,
        }}
      >
        <div style={{ display: "flex", gap: 7 }}>
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              style={{
                width: 11,
                height: 11,
                borderRadius: "50%",
                background: "rgb(196 255 236 / .3)",
              }}
            />
          ))}
        </div>
        <div
          style={{
            flex: 1,
            height: 32,
            borderRadius: 16,
            background: C.ink,
            color: C.muted,
            font: `15px/32px ${MONO}`,
            padding: "0 16px",
          }}
        >
          {url}
        </div>
        <div
          style={{
            position: "relative",
            width: 42,
            height: 42,
            borderRadius: 11,
            display: "grid",
            placeItems: "center",
            background: C.paper,
          }}
        >
          {pulse ? (
            <span
              style={{
                position: "absolute",
                inset: -3,
                borderRadius: 14,
                border: `3px solid ${C.rec}`,
                opacity: 1 - ring,
                scale: 1 + ring * 0.55,
              }}
            />
          ) : null}
          <Img src={ICONS[icon]} style={{ width: 30, height: 30 }} />
        </div>
      </div>
      {children}
    </div>
  );
};

const PEOPLE: [string, string][] = [
  ["AK", C.mint],
  ["MS", C.paper],
  ["JL", C.sage],
  ["You", C.mintSoft],
];

/** Generic call tiles with initials and a control row, in the left part of the window. */
export const CallTiles: React.FC<{ clearRight?: number }> = ({
  clearRight = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <div
      style={{
        position: "absolute",
        inset: `${WINDOW.bar}px ${clearRight}px 0 0`,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 12,
          padding: "16px 16px 70px",
        }}
      >
        {PEOPLE.map(([initials, color], i) => {
          const pop = spring({
            frame: frame + 4 - i * 4,
            fps,
            config: { damping: 11, mass: 0.6 },
          });
          return (
            <div
              key={initials}
              style={{
                borderRadius: 14,
                background: `linear-gradient(160deg, ${C.tileTop}, ${C.tileBottom})`,
                display: "grid",
                placeItems: "center",
                scale: interpolate(pop, [0, 1], [0.7, 1]),
              }}
            >
              <div
                style={{
                  width: 62,
                  height: 62,
                  borderRadius: "50%",
                  background: color,
                  color: C.ink,
                  display: "grid",
                  placeItems: "center",
                  font: `700 ${initials.length > 2 ? 17 : 23}px ${FONT}`,
                  boxShadow: `0 0 0 ${5 + 3 * Math.sin(frame / 6 + i * 2)}px rgb(120 226 196 / .22)`,
                }}
              >
                {initials}
              </div>
            </div>
          );
        })}
      </div>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 16,
          display: "flex",
          justifyContent: "center",
          gap: 10,
        }}
      >
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            style={{
              width: 38,
              height: 38,
              borderRadius: "50%",
              background: "rgb(196 255 236 / .2)",
            }}
          />
        ))}
        <span
          style={{
            width: 60,
            height: 38,
            borderRadius: 19,
            background: "rgb(196 255 236 / .42)",
          }}
        />
      </div>
    </div>
  );
};

/** A card in the middle of the tab: the screen before joining, or after the call. */
export const TabCard: React.FC<{
  title: string;
  note: string;
  button?: string;
  clearRight?: number;
  pressedAt?: number;
}> = ({ title, note, button, clearRight = 0, pressedAt = 1e6 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const press = spring({
    frame: frame - pressedAt,
    fps,
    config: { damping: 9, mass: 0.5 },
  });
  return (
    <div
      style={{
        position: "absolute",
        inset: `${WINDOW.bar}px ${clearRight}px 0 0`,
        display: "grid",
        placeItems: "center",
      }}
    >
      <div
        style={{
          display: "grid",
          justifyItems: "center",
          gap: 12,
          padding: "26px 40px",
          borderRadius: 20,
          background: `linear-gradient(160deg, ${C.tileTop}, ${C.tileBottom})`,
          boxShadow: "0 0 0 1px rgb(196 255 236 / .16)",
        }}
      >
        <div
          style={{
            font: `800 30px ${FONT}`,
            color: C.text,
            letterSpacing: "-0.02em",
          }}
        >
          {title}
        </div>
        <div style={{ font: `400 19px ${FONT}`, color: C.muted }}>{note}</div>
        {button ? (
          <div
            style={{
              marginTop: 6,
              padding: "13px 38px",
              borderRadius: 999,
              background: `linear-gradient(135deg, ${C.mintSoft}, ${C.mint})`,
              color: C.ink,
              font: `800 21px ${FONT}`,
              scale: interpolate(press, [0, 0.5, 1], [1, 0.9, 1]),
            }}
          >
            {button}
          </div>
        ) : null}
      </div>
    </div>
  );
};

const popupCache = new Map<string, string>();

/** The extension popup: the product's own markup and stylesheet (see popup.ts), shown enlarged. */
export const Popup: React.FC<{
  id: string;
  theme?: Theme;
  patch?: (html: string) => string;
  style?: React.CSSProperties;
}> = ({ id, theme = "light", patch, style }) => {
  const key = `${id}/${theme}`;
  if (!popupCache.has(key)) popupCache.set(key, popupHtml(id, theme));
  const html = popupCache.get(key) as string;
  return (
    <div
      style={{ width: 340, ...style }}
      dangerouslySetInnerHTML={{ __html: patch ? patch(html) : html }}
    />
  );
};

export const POPUP_ZOOM = 1.12;
/** Where the popup hangs: under the toolbar icon, at the right edge of the window. */
export const POPUP_AT: React.CSSProperties = {
  position: "absolute",
  top: WINDOW.top + WINDOW.bar + 6,
  right: WINDOW.right + 10,
  transformOrigin: "top right",
};

/** A pointer that travels to a spot and clicks there at frame `at`. */
export const Click: React.FC<{
  at: number;
  x: number;
  y: number;
  fromX?: number;
  fromY?: number;
}> = ({ at, x, y, fromX = x - 170, fromY = y + 190 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const travel = spring({
    frame: frame - (at - 16),
    fps,
    config: { damping: 18, mass: 0.8 },
  });
  const ripple = interpolate(frame, [at, at + 12], [0, 1], clamp);
  const gone = interpolate(frame, [at + 14, at + 22], [1, 0], clamp);
  if (frame < at - 16) return null;
  return (
    <>
      <span
        style={{
          position: "absolute",
          left: x - 26,
          top: y - 26,
          width: 52,
          height: 52,
          borderRadius: "50%",
          border: `4px solid ${C.mint}`,
          opacity: frame >= at ? 1 - ripple : 0,
          scale: 0.4 + ripple,
        }}
      />
      <svg
        aria-hidden="true"
        width="30"
        height="34"
        viewBox="0 0 30 34"
        style={{
          position: "absolute",
          left: interpolate(travel, [0, 1], [fromX, x]),
          top: interpolate(travel, [0, 1], [fromY, y]),
          opacity: gone,
        }}
      >
        <path
          d="M3 2 L3 26 L10 20 L15 31 L20 29 L15 18 L24 18 Z"
          fill={C.paper}
          stroke={C.ink}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </svg>
    </>
  );
};

/** Step caption at the bottom of a scene. `delay` keeps it out of the way while the scene slides in. */
export const Caption: React.FC<{
  step: number;
  title: string;
  note?: string;
  delay?: number;
}> = ({ step, title, note, delay = 0 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const up = delay
    ? spring({ frame: frame - delay, fps, config: { damping: 13, mass: 0.6 } })
    : 1;
  return (
    <div
      style={{
        position: "absolute",
        left: WINDOW.left,
        bottom: 30,
        height: 62,
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "0 26px 0 11px",
        borderRadius: 31,
        background: C.ink,
        boxShadow: "0 0 0 1px rgb(196 255 236 / .3)",
        translate: `0px ${interpolate(up, [0, 1], [30, 0])}px`,
        opacity: interpolate(up, [0, 0.5], [0, 1], clamp),
      }}
    >
      <span
        style={{
          width: 42,
          height: 42,
          borderRadius: "50%",
          background: `linear-gradient(135deg, ${C.mintSoft}, ${C.mint})`,
          color: C.ink,
          display: "grid",
          placeItems: "center",
          font: `800 21px ${FONT}`,
        }}
      >
        {step}
      </span>
      <span
        style={{
          font: `800 27px ${FONT}`,
          color: C.text,
          letterSpacing: "-0.015em",
        }}
      >
        {title}
      </span>
      {note ? (
        <span style={{ font: `500 19px ${FONT}`, color: C.muted }}>{note}</span>
      ) : null}
    </div>
  );
};

export const easeOut = Easing.bezier(0.16, 1, 0.3, 1);
export { clamp };
