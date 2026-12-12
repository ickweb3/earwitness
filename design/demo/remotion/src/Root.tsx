import { Composition, Still } from "remotion";
import { CUT, DemoRecord, RECORD_SCENES } from "./DemoRecord";
import { DemoTranscript, TRANSCRIPT_SCENES } from "./DemoTranscript";
import { Hero } from "./Hero";

const FPS = 30;
// A timeline is as long as its scenes minus the overlap of the transitions between them.
const frames = (scenes: number[]) =>
  Math.round(
    (scenes.reduce((a, b) => a + b, 0) - CUT * (scenes.length - 1)) * FPS,
  );

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Still id="Hero" component={Hero} width={1280} height={640} />
      <Composition
        id="DemoRecord"
        component={DemoRecord}
        durationInFrames={frames(RECORD_SCENES)}
        fps={FPS}
        width={960}
        height={600}
      />
      <Composition
        id="DemoTranscript"
        component={DemoTranscript}
        durationInFrames={frames(TRANSCRIPT_SCENES)}
        fps={FPS}
        width={960}
        height={600}
      />
    </>
  );
};
