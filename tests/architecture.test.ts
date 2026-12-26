// The layer order inside src/sim (core < voxel, physics < game < editor, ai), and who may import whom around it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const RANK: Record<string, number> = { core: 0, voxel: 1, physics: 1, game: 2, editor: 3, ai: 3 };

interface Import {
  from: string;
  /** The imported file from the repo root, or the bare name of a package. */
  to: string;
  typeOnly: boolean;
}

const root = fileURLToPath(new URL('..', import.meta.url));

function importsOf(from: string): Import[] {
  const found: Import[] = [];
  const add = (spec: ts.Node | undefined, typeOnly: boolean) => {
    if (!spec || !ts.isStringLiteralLike(spec)) return;
    let to = spec.text;
    if (to.startsWith('.')) {
      // a `.js` suffix names the `.ts` file too
      to = posix.join(posix.dirname(from), to).replace(/\.js$/, '');
      to = [`${to}.ts`, `${to}/index.ts`].find((f) => existsSync(root + f)) ?? to;
    }
    found.push({ from, to, typeOnly });
  };
  const allType = (els: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>) =>
    els.length > 0 && els.every((e) => e.isTypeOnly);
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const c = node.importClause; // none: a side-effect import
      const named = c?.namedBindings;
      add(
        node.moduleSpecifier,
        !!c && (c.isTypeOnly || (!c.name && !!named && ts.isNamedImports(named) && allType(named.elements))),
      );
    } else if (ts.isExportDeclaration(node)) {
      const named = node.exportClause;
      add(node.moduleSpecifier, node.isTypeOnly || (!!named && ts.isNamedExports(named) && allType(named.elements)));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, true);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0], false);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(from, readFileSync(root + from, 'utf8'), ts.ScriptTarget.Latest));
  return found;
}

const imports = readdirSync(`${root}src`, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => `src/${f.replaceAll('\\', '/')}`)
  .sort()
  .flatMap(importsOf);
const sim = imports.filter((i) => i.from.startsWith('src/sim/'));
const layerOf = (file: string) => file.split('/')[2]!;
const say = (i: Import, why: string) => `${i.from} imports ${i.to}: ${why}`;

it('reads the imports it checks', () => {
  // without this, a renamed src/sim would leave the tests below with nothing to check
  expect(sim.length).toBeGreaterThan(0);
});

it('src/sim imports nothing outside src/sim', () => {
  const offenders = sim
    .filter((i) => !i.to.startsWith('src/sim/'))
    .map((i) => say(i, 'the server runs src/sim, so it may use only itself'));
  expect(offenders).toEqual([]);
});

it('no sim layer imports a higher one', () => {
  const offenders = sim
    .filter((i) => i.to.startsWith('src/sim/'))
    // `!(<=)` so that a folder with no rank is an offender too
    .filter((i) => !(RANK[layerOf(i.to)]! <= RANK[layerOf(i.from)]!))
    .map((i) => say(i, `${layerOf(i.from)} may not import ${layerOf(i.to)} (core < voxel, physics < game < editor, ai)`));
  expect(offenders).toEqual([]);
});

it('net, storage, render and audio import neither ui nor app', () => {
  const offenders = imports
    .filter((i) => /^src\/(net|storage|render|audio)\//.test(i.from) && /^src\/(ui|app)\//.test(i.to))
    .map((i) => say(i, 'ui and app sit above this folder'));
  expect(offenders).toEqual([]);
});

it('nothing imports main.ts', () => {
  const offenders = imports
    .filter((i) => i.to === 'src/main.ts')
    .map((i) => say(i, 'main.ts is the entry point and starts the game when loaded'));
  expect(offenders).toEqual([]);
});

it('src/sim has no runtime import cycles', () => {
  const edges = new Map<string, string[]>();
  for (const i of sim) if (!i.typeOnly) edges.set(i.from, [...(edges.get(i.from) ?? []), i.to]);
  const cycles: string[] = [];
  const done = new Set<string>();
  const path: string[] = [];
  const walk = (file: string) => {
    const at = path.indexOf(file);
    if (at >= 0) {
      const loop = [...path.slice(at), file].join(' imports ');
      cycles.push(`${loop}: files in a loop load half-built, depending on which comes first`);
    }
    if (at >= 0 || done.has(file)) return;
    path.push(file);
    edges.get(file)?.forEach(walk);
    path.pop();
    done.add(file);
  };
  [...edges.keys()].forEach(walk);
  expect(cycles).toEqual([]);
});
