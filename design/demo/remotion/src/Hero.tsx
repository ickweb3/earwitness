import type React from "react";
import { AbsoluteFill } from "remotion";
import lockupDark from "../../../brand/lockup-dark.svg?raw";
import { Backdrop, C, FONT, Popup } from "./parts";
import { FILE } from "./DemoRecord";
import { setText } from "./popup";

const CHIPS = [
  "Starts on join",
  "You and others on separate channels",
  "Who spoke when",
  "Optional transcripts",
];

/** README banner (a still). */
export const Hero: React.FC = () => {
  return (
    <AbsoluteFill style={{ fontFamily: FONT, color: C.text }}>
      <Backdrop bars={false} />
      <div style={{ position: "absolute", left: 72, top: 112, width: 620 }}>
        <div
          style={{ height: 44, width: 356 }}
          dangerouslySetInnerHTML={{ __html: lockupDark }}
        />
        <div
          style={{
            font: `800 51px/1.08 ${FONT}`,
            letterSpacing: "-0.03em",
            margin: "44px 0 20px",
          }}
        >
          Your Meet calls,
          <br />
          recorded{" "}
          <span style={{ whiteSpace: "nowrap" }}>
            <span
              style={{
                background: `linear-gradient(90deg, ${C.mintSoft}, ${C.mint} 60%, ${C.paper})`,
                WebkitBackgroundClip: "text",
                color: "transparent",
              }}
            >
              by themselves.
            </span>
          </span>
        </div>
        <div
          style={{
            font: `400 21px/1.4 ${FONT}`,
            color: C.mintSoft,
            opacity: 0.9,
            marginBottom: 30,
          }}
        >
          A Chrome extension that saves every Google Meet call to a local audio
          file. No bot, no click, no account.
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {CHIPS.map((chip) => (
            <span
              key={chip}
              style={{
                font: `500 16px ${FONT}`,
                padding: "8px 15px",
                borderRadius: 999,
                background: "rgb(7 22 19 / .55)",
                boxShadow: "inset 0 0 0 1px rgb(196 255 236 / .45)",
                color: C.mintSoft,
              }}
            >
              {chip}
            </span>
          ))}
        </div>
      </div>
      <Popup
        id="recording"
        theme="dark"
        patch={(html) =>
          setText(setText(html, "timer", "00:47:56"), "size-chip-text", "32 MB")
        }
        style={{
          position: "absolute",
          left: 704,
          top: 64,
          rotate: "-4deg",
          scale: 1.08,
        }}
      />
      <Popup
        id="saved"
        theme="light"
        patch={(html) =>
          setText(
            setText(html, "file-name", `${FILE}-audio.webm`),
            "file-meta",
            "48 min · 32 MB · Downloads folder",
          )
        }
        style={{
          position: "absolute",
          left: 904,
          top: 208,
          rotate: "4deg",
          scale: 1.08,
        }}
      />
    </AbsoluteFill>
  );
};
