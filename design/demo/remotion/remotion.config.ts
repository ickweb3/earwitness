import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("png");
Config.setOverwriteOutput(true);
Config.setDefaultPremountInSeconds(2);

// `import text from "file?raw"` gives the file's text. The popup shown in the
// videos is the extension's own markup and stylesheet (design/popup), read as
// text, so the videos cannot drift from the product.
Config.overrideWebpackConfig((config) => ({
  ...config,
  module: {
    ...config.module,
    rules: [
      { resourceQuery: /raw/, type: "asset/source" },
      ...(config.module?.rules ?? []).map((rule) =>
        rule && typeof rule === "object"
          ? { ...rule, resourceQuery: { not: [/raw/] } }
          : rule,
      ),
    ],
  },
}));
