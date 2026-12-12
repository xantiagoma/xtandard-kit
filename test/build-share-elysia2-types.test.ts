/**
 * `shareElysia2Types`, end to end on a product-shaped fixture: the real pack build (rolldown dts
 * chunks), the real `tsc -p tsconfig.elysia2.build.json` emit, then a consumer that creates the
 * engine from the root entry and passes it to the `/elysia2` API. The engine is a class with a
 * `#private` field, so the two declaration copies are nominally different until shared.
 *
 * @module
 */

import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixElysia2Types, shareElysia2Types } from "../src/build/fix-elysia2-types.ts";

const run = promisify(execFile);
const kit = resolve(import.meta.dirname, "..");
// Inside the kit (gitignored `tmp/`) so `elysia`, `elysia-v2` and `vite-plus` resolve from the
// kit's node_modules; not under node_modules itself, where tsc and the pack treat it as a library
// and emit nothing.
const root = join(kit, "tmp", `share-elysia2-${process.pid}`);
const bin = (name: string) => join(kit, "node_modules/.bin", name);

const files: Record<string, string> = {
  "package.json": JSON.stringify({
    name: "fx-product",
    type: "module",
    peerDependencies: { elysia: "*" },
    exports: {
      ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" },
      "./catalog": { types: "./dist/catalog.d.mts", default: "./dist/catalog.mjs" },
      "./panel": { types: "./dist/panel.d.mts", default: "./dist/panel.mjs" },
      "./elysia2": {
        types: "./dist/types-elysia2/entry-elysia2.d.ts",
        default: "./dist/entry-elysia2.mjs",
      },
    },
  }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      target: "ESNext",
      module: "Preserve",
      moduleResolution: "bundler",
      allowImportingTsExtensions: true,
      verbatimModuleSyntax: true,
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      types: [],
    },
    include: ["src/**/*.ts"],
  }),
  "tsconfig.elysia2.build.json": JSON.stringify({
    extends: "./tsconfig.json",
    compilerOptions: {
      paths: { elysia: [join(kit, "node_modules/elysia-v2")] },
      noEmit: false,
      declaration: true,
      emitDeclarationOnly: true,
      outDir: "dist/types-elysia2",
      rootDir: "src",
    },
    include: ["src/entry-elysia2.ts"],
  }),
  "vite.config.ts": `import { defineConfig } from "vite-plus";
export default defineConfig({
  pack: [{ entry: ["src/index.ts", "src/catalog.ts", "src/panel.ts", "src/entry-elysia2.ts"], dts: true, format: ["esm", "cjs"] }],
});
`,
  "src/catalog.ts": `/** A catalog. */
export interface Catalog<E extends Record<string, unknown> = Record<string, unknown>> {
  events: E;
}
export function defineCatalog<const E extends Record<string, unknown>>(events: E): Catalog<E> {
  return { events };
}
`,
  "src/engine.ts": `import type { Catalog } from "./catalog.ts";
/** Options for {@link createEngine}. */
export interface EngineOptions<C extends Catalog | undefined> {
  catalog?: C;
}
/** The engine; \`#id\` makes it nominal. */
export class Engine<C extends Catalog | undefined = Catalog | undefined> {
  #id = 1;
  constructor(readonly options: EngineOptions<C>) {}
  track(name: C extends Catalog<infer E> ? keyof E & string : string): number {
    return name.length + this.#id;
  }
}
export function createEngine<C extends Catalog | undefined = undefined>(options: EngineOptions<C> = {}): Engine<C> {
  return new Engine(options);
}
`,
  "src/index.ts": `export * from "./engine.ts";\n`,
  // A second entry using the framework-agnostic adapter code puts it in a shared chunk, as each
  // product's \`elysia-shared\` is (used by \`/elysia\` and \`/elysia2\`).
  "src/panel.ts": `export { panel, type PanelOptions } from "./adapters/shared.ts";\n`,
  "src/adapters/shared.ts": `import type { Catalog } from "../catalog.ts";
import type { Engine } from "../engine.ts";
/** Framework-agnostic panel options. */
export interface PanelOptions<C extends Catalog | undefined = Catalog | undefined> {
  engine: Engine<C>;
  prefix?: string;
}
export function panel<C extends Catalog | undefined>(options: PanelOptions<C>): (request: Request) => Response {
  return () => new Response(String(options.engine.options.catalog !== undefined));
}
`,
  "src/adapters/elysia2.ts": `import { Elysia } from "elysia";
import type { Catalog } from "../catalog.ts";
import { panel, type PanelOptions } from "./shared.ts";
export { panel };
export function enginePlugin<C extends Catalog | undefined>(options: PanelOptions<C>) {
  return new Elysia({ prefix: options.prefix }).decorate("engine", options.engine).get("/", () => "ok");
}
`,
  "src/entry-elysia2.ts": `export * from "./adapters/elysia2.ts";\n`,
  "consumer.ts": `import { createEngine, type Engine } from "fx-product";
import { defineCatalog } from "fx-product/catalog";
import { enginePlugin, panel } from "fx-product/elysia2";
const engine = createEngine({ catalog: defineCatalog({ signup: 1 }) });
panel({ engine });
const app = enginePlugin({ engine, prefix: "/x" });
export const same: Engine<ReturnType<typeof defineCatalog<{ signup: 1 }>>> = app.decorator.engine;
`,
};

/** Type-check the consumer as a product user would (Elysia 2 installed as `elysia`). */
function consumerErrors(): string[] {
  const program = ts.createProgram([join(root, "consumer.ts")], {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
    baseUrl: root,
    paths: { elysia: [join(kit, "node_modules/elysia-v2")] },
  });
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

beforeAll(async () => {
  await rm(root, { recursive: true, force: true });
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  await run(bin("vp"), ["pack"], { cwd: root });
  await run(bin("tsc"), ["-p", "tsconfig.elysia2.build.json"], { cwd: root });
}, 120_000);
afterAll(() => rm(root, { recursive: true, force: true }));

// Type-checking against Elysia 2's declarations takes seconds (more under CI coverage).
describe("shareElysia2Types (pack + tsc fixture)", { timeout: 60_000 }, () => {
  const dir = () => join(root, "dist/types-elysia2");

  it("reproduces: tsc's own copies make the root engine unassignable to /elysia2", () => {
    const errors = consumerErrors();
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join("\n")).toMatch(/private|different types|not assignable/i);
  });

  it("re-exports the pack's declarations, keeps the Elysia ones, and the consumer type-checks", async () => {
    await fixElysia2Types({ dir: dir() });
    const result = await shareElysia2Types({ dir: dir() });
    expect(result.kept).toEqual(["src/adapters/elysia2"]);
    expect(result.files).toBe(3); // catalog, engine, adapters/shared

    const engine = await readFile(join(dir(), "engine.d.ts"), "utf8");
    expect(engine).toMatch(/^import \{ .*\bas Engine\b.* \} from "\.\.\/[\w-]+\.mjs";$/m);
    expect(engine).not.toMatch(/declare class Engine/);
    const shared = await readFile(join(dir(), "adapters/shared.d.ts"), "utf8");
    expect(shared).toMatch(/from "\.\.\/\.\.\/[\w-]+\.mjs"/);
    const adapter = await readFile(join(dir(), "adapters/elysia2.d.ts"), "utf8");
    expect(adapter).toMatch(/import\("elysia"\)|from "elysia"/);

    expect(consumerErrors()).toEqual([]);
  });

  it("is idempotent", async () => {
    const before = await readFile(join(dir(), "engine.d.ts"), "utf8");
    expect((await shareElysia2Types({ dir: dir() })).files).toBe(0);
    expect(await readFile(join(dir(), "engine.d.ts"), "utf8")).toBe(before);
  });
});
