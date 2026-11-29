// Builds the deployable Lambda package into dist/lambda:
//   index.mjs     the bundled handler
//   public/       gzipped, content-hashed client assets plus manifest.json
//   package.json  lets `sam build` treat the folder as a dependency-free function
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import * as esbuild from "esbuild";

const root = dirname(fileURLToPath(import.meta.url));
export const LAMBDA_DIR = join(root, "dist", "lambda");
const PUBLIC_DIR = join(LAMBDA_DIR, "public");
// Kept apart from the deployable folder so running the dev server can't affect a deployment.
export const DEV_PUBLIC_DIR = join(root, "dist", "dev-public");

/** Writes each build output as <name>-<hash>.<ext> (gzipped) and records the names in manifest.json. */
const writeAssets: esbuild.Plugin = {
  name: "write-assets",
  setup(build) {
    const outDir = build.initialOptions.outdir!;
    build.onEnd((result) => {
      if (result.errors.length || !result.outputFiles) return;
      rmSync(outDir, { recursive: true, force: true });
      mkdirSync(outDir, { recursive: true });
      const manifest: Record<string, string> = {};
      for (const file of result.outputFiles) {
        const [name, ext] = basename(file.path).split(".");
        const hash = createHash("sha256").update(file.contents).digest("hex").slice(0, 12);
        const hashed = `${name}-${hash}.${ext}`;
        writeFileSync(join(outDir, hashed), gzipSync(file.contents));
        manifest[ext] = hashed;
      }
      writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest));
    });
  },
};

export const clientOptions = (dev: boolean): esbuild.BuildOptions => ({
  entryPoints: { app: join(root, "client", "main.tsx") },
  bundle: true,
  format: "esm",
  target: "es2020",
  jsx: "automatic",
  minify: !dev,
  sourcemap: dev ? "inline" : false,
  outdir: dev ? DEV_PUBLIC_DIR : PUBLIC_DIR,
  write: false,
  define: { "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production") },
  plugins: [writeAssets],
  logLevel: "info",
});

async function buildAll() {
  rmSync(LAMBDA_DIR, { recursive: true, force: true });
  mkdirSync(LAMBDA_DIR, { recursive: true });
  await esbuild.build(clientOptions(false));
  await esbuild.build({
    entryPoints: [join(root, "server", "handler.ts")],
    outfile: join(LAMBDA_DIR, "index.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    minify: true,
    // Some AWS SDK dependencies are CommonJS and expect `require` to exist.
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    logLevel: "info",
  });
  writeFileSync(join(LAMBDA_DIR, "package.json"), JSON.stringify({ name: "lambdahost-editor", version: "1.0.0", private: true, type: "module" }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await buildAll();
