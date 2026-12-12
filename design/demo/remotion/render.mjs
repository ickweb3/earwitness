// Renders the README visuals into ../../../docs:
//   hero.png (2560x1280), demo-record.gif, demo-transcript.gif (960 wide, 15 fps)
// The GIFs go through PNG frames and an ffmpeg palette, which keeps the gradients clean.
//   node render.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const docs = join(here, "../../../docs");
const run = (cmd, args) =>
  execFileSync(cmd, args, { cwd: here, stdio: "inherit" });
mkdirSync(docs, { recursive: true });

run("npx", ["remotion", "still", "Hero", join(docs, "hero.png"), "--scale=2"]);

for (const [id, name] of [
  ["DemoRecord", "demo-record"],
  ["DemoTranscript", "demo-transcript"],
]) {
  const frames = mkdtempSync(join(tmpdir(), `${name}-`));
  run("npx", [
    "remotion",
    "render",
    id,
    frames,
    "--sequence",
    "--image-format=png",
    "--every-nth-frame=2",
  ]);
  run("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-framerate",
    "15",
    "-pattern_type",
    "glob",
    "-i",
    join(frames, "*.png"),
    "-vf",
    "split[a][b];[a]palettegen=max_colors=144:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
    "-loop",
    "0",
    join(docs, `${name}.gif`),
  ]);
  rmSync(frames, { recursive: true, force: true });
  console.log(`docs/${name}.gif`);
}
