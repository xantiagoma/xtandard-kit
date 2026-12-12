/**
 * Post-build step for a product's `/elysia2` declarations.
 *
 * `tsc -p tsconfig.elysia2.build.json` emits the `/elysia2` declarations against Elysia 2 (the pack
 * build types every entry against the Elysia 1 the repos develop on). Two fixes follow:
 *
 * 1. {@link fixElysia2Types}: tsc may spell the `elysia-v2` devDep alias where it names an inferred
 *    type (`import("elysia-v2/types")`). Consumers install Elysia 2 as plain `elysia`, so the
 *    specifier is rewritten.
 * 2. {@link shareElysia2Types}: tsc emits its own copy of every module the adapter reaches (the
 *    engine, the catalog, the options). Those copies are different declarations from the ones the
 *    root entry ships in the pack's chunks, so an engine created from the root entry is not
 *    assignable to the `/elysia2` API ("Two different types with this name exist"). Each copy
 *    that does not import `elysia` becomes a re-export of the pack chunk that declares the same
 *    module; only the Elysia-specific declarations stay.
 *
 * @module
 */

import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import type * as TS from "typescript";
import { importPeer } from "../internal/peer.ts";

/** Options for {@link fixElysia2Types}. */
export interface FixElysia2TypesOptions {
  /** The declarations directory; `"dist/types-elysia2"` by default. */
  dir?: string;
  /** The alias to rewrite; `"elysia-v2"` by default. */
  from?: string;
  /** What it becomes; `"elysia"` by default. */
  to?: string;
}

/** Rewrite `"<from>"` / `"<from>/…"` module specifiers to `<to>` in a string. */
export function rewriteSpecifiers(source: string, from = "elysia-v2", to = "elysia"): string {
  const name = escapeRegExp(from);
  return source.replace(new RegExp(`(["'])${name}(\\/[^"']*)?\\1`, "g"), `$1${to}$2$1`);
}

/**
 * Rewrite the alias in every `.d.ts`/`.d.mts`/`.d.cts` under `dir` (recursively). Resolves to the
 * number of files changed.
 */
export async function fixElysia2Types(options: FixElysia2TypesOptions = {}): Promise<number> {
  const dir = options.dir ?? "dist/types-elysia2";
  let rewritten = 0;
  for (const rel of await readdir(dir, { recursive: true })) {
    if (!/\.d\.[mc]?ts$/.test(rel)) continue;
    const path = join(dir, rel);
    const src = await readFile(path, "utf8");
    const out = rewriteSpecifiers(src, options.from, options.to);
    if (out !== src) {
      await writeFile(path, out);
      rewritten++;
    }
  }
  return rewritten;
}

/** Options for {@link shareElysia2Types}. */
export interface ShareElysia2TypesOptions {
  /** The tsc declarations directory; `"dist/types-elysia2"` by default. */
  dir?: string;
  /** Where the pack build wrote its `.d.mts` entries and chunks; the parent of `dir` by default. */
  packDir?: string;
  /** The source root, as the pack's `//#region` markers spell it; `"src"` by default. */
  rootDir?: string;
  /**
   * The framework a module must import to keep its own declarations; `"elysia"` by default. Run
   * this after {@link fixElysia2Types}, so the alias is already spelled this way.
   */
  framework?: string;
}

/** What {@link shareElysia2Types} changed. */
export interface ShareElysia2TypesResult {
  /** Declaration files rewritten to re-export from the pack. */
  files: number;
  /** Declarations replaced by a re-export. */
  names: number;
  /** Modules kept as emitted because they import the framework. */
  kept: string[];
}

/** A pack declaration: the chunk file that exports it, and the name it is exported under. */
interface PackExport {
  file: string;
  alias: string;
}

/**
 * Point the `/elysia2` declarations at the pack's shared chunks.
 *
 * The pack (rolldown-plugin-dts) marks each source module's declarations with
 * `//#region src/<module>.d.ts` and exports them from the chunk under short aliases. For every
 * tsc declaration file under `dir` that does not import the framework, each declaration the pack
 * exports for the same module is replaced by
 * `import { <alias> as <Name> } from "<chunk>.mjs"` (re-exported if it was exported). Declarations
 * the pack does not export (nothing outside the elysia2 entry uses them) stay as emitted, and so
 * does anything the pack declares only in a file that imports the framework (the pack's own
 * adapter entries, typed against the other major).
 *
 * Only the ESM declarations (`.d.mts` chunks) are shared: the `/elysia2` `types` condition points
 * at one `.d.ts` tree for both `import` and `require`.
 *
 * Run after the pack build and after {@link fixElysia2Types}.
 */
export async function shareElysia2Types(
  options: ShareElysia2TypesOptions = {},
): Promise<ShareElysia2TypesResult> {
  const dir = options.dir ?? "dist/types-elysia2";
  const packDir = options.packDir ?? dirname(dir);
  const rootDir = (options.rootDir ?? "src").replace(/\/+$/, "");
  const framework = new RegExp(`(["'])${escapeRegExp(options.framework ?? "elysia")}(/[^"']*)?\\1`);
  const result: ShareElysia2TypesResult = { files: 0, names: 0, kept: [] };

  const chunks = (await readdir(packDir)).filter((f) => f.endsWith(".d.mts")).sort();
  if (chunks.length === 0) return result;
  const ts = await loadTypeScript();
  const pack = await indexPack(ts, packDir, chunks, framework);

  for (const rel of (await readdir(dir, { recursive: true })).sort()) {
    if (!rel.endsWith(".d.ts")) continue;
    const path = join(dir, rel);
    const text = await readFile(path, "utf8");
    const module = `${rootDir}/${rel.slice(0, -".d.ts".length).split(sep).join("/")}`;
    if (framework.test(text)) {
      result.kept.push(module);
      continue;
    }
    const exports = pack.get(module);
    if (!exports) continue;
    const shared = shareModule(ts, text, rel, exports, (file) => {
      const spec = relative(dirname(path), join(packDir, file))
        .split(sep)
        .join("/")
        .replace(/\.d\.mts$/, ".mjs");
      return spec.startsWith(".") ? spec : `./${spec}`;
    });
    if (!shared) continue;
    await writeFile(path, shared.text);
    result.files++;
    result.names += shared.names;
  }
  return result;
}

/** module (`src/engine`) → declared name → where the pack exports it. */
async function indexPack(
  ts: typeof TS,
  packDir: string,
  chunks: string[],
  framework: RegExp,
): Promise<Map<string, Map<string, PackExport>>> {
  const index = new Map<string, Map<string, PackExport>>();
  for (const file of chunks) {
    const text = await readFile(join(packDir, file), "utf8");
    // The pack's own adapter entries are typed against the other major: never a source.
    if (framework.test(text)) continue;
    const regions = [...text.matchAll(/^\/\/#region (\S+)\s*$/gm)].map((m) => ({
      at: m.index,
      module: m[1]!.replace(/(\.d)?\.[mc]?tsx?$/, ""),
    }));
    if (regions.length === 0) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false);
    const declaredIn = new Map<string, string>();
    const exported = new Map<string, string>();
    for (const statement of source.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        !statement.moduleSpecifier &&
        statement.exportClause &&
        ts.isNamedExports(statement.exportClause)
      ) {
        for (const el of statement.exportClause.elements) {
          exported.set((el.propertyName ?? el.name).text, el.name.text);
        }
        continue;
      }
      const names = declaredNames(ts, statement);
      if (names.length === 0) continue;
      const start = statement.getStart(source);
      const region = regions.findLast((r) => r.at < start);
      if (!region) continue;
      for (const name of names) {
        declaredIn.set(name, region.module);
        if (hasModifier(ts, statement, ts.SyntaxKind.ExportKeyword)) exported.set(name, name);
      }
    }
    for (const [local, module] of declaredIn) {
      const alias = exported.get(local);
      if (alias === undefined) continue;
      let names = index.get(module);
      if (!names) index.set(module, (names = new Map()));
      // rolldown renames a local that collides with another (`RouteSpec$1`).
      const name = local.replace(/\$\d+$/, "");
      if (!names.has(name)) names.set(name, { file, alias });
    }
  }
  return index;
}

/** Rewrite one tsc declaration file; `undefined` when nothing in it is shared. */
function shareModule(
  ts: typeof TS,
  text: string,
  fileName: string,
  exports: Map<string, PackExport>,
  specifier: (chunk: string) => string,
): { text: string; names: number } | undefined {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  // Names a local `export { a, b as c }` already exports; the import binding keeps them working.
  const exportedByList = new Set<string>();
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      !statement.moduleSpecifier &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const el of statement.exportClause.elements) {
        exportedByList.add((el.propertyName ?? el.name).text);
      }
    }
  }

  const removed: Array<[number, number]> = [];
  const imports = new Map<string, Map<string, string>>();
  const reexports = new Set<string>();
  for (const statement of source.statements) {
    if (hasModifier(ts, statement, ts.SyntaxKind.DefaultKeyword)) continue;
    const names = declaredNames(ts, statement);
    if (names.length === 0 || !names.every((n) => exports.has(n))) continue;
    removed.push([statement.getStart(source, true), statement.getEnd()]);
    const exported = hasModifier(ts, statement, ts.SyntaxKind.ExportKeyword);
    for (const name of names) {
      const { file, alias } = exports.get(name)!;
      let bindings = imports.get(file);
      if (!bindings) imports.set(file, (bindings = new Map()));
      bindings.set(name, alias);
      if (exported && !exportedByList.has(name)) reexports.add(name);
    }
  }
  if (removed.length === 0) return undefined;

  let body = "";
  let at = 0;
  for (const [start, end] of removed) {
    body += text.slice(at, start);
    at = end;
  }
  body += text.slice(at);
  body = body.replace(/\n{3,}/g, "\n\n");

  const header = [...imports]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, bindings]) => {
      const list = [...bindings]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, alias]) => (name === alias ? name : `${alias} as ${name}`));
      return `import { ${list.join(", ")} } from "${specifier(file)}";`;
    });
  if (reexports.size > 0) header.push(`export { ${[...reexports].sort().join(", ")} };`);
  const names = [...imports.values()].reduce((n, b) => n + b.size, 0);
  return { text: `${header.join("\n")}\n${body}`, names };
}

/** The names a top-level statement declares (functions, classes, types, enums, namespaces, vars). */
function declaredNames(ts: typeof TS, statement: TS.Statement): string[] {
  if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isEnumDeclaration(statement)
  ) {
    return statement.name ? [statement.name.text] : [];
  }
  if (ts.isModuleDeclaration(statement)) {
    return ts.isIdentifier(statement.name) && !(statement.flags & ts.NodeFlags.GlobalAugmentation)
      ? [statement.name.text]
      : [];
  }
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((d) =>
      ts.isIdentifier(d.name) ? [d.name.text] : [],
    );
  }
  return [];
}

function hasModifier(ts: typeof TS, node: TS.Node, kind: TS.SyntaxKind): boolean {
  return (
    (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === kind)) ?? false
  );
}

async function loadTypeScript(): Promise<typeof TS> {
  // `typescript` is CommonJS: its API is the default export under Node ESM.
  return importPeer("typescript", "@xtandard/kit/build", async () => {
    const mod = (await import("typescript")) as typeof TS & { default?: typeof TS };
    return mod.default ?? mod;
  });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
