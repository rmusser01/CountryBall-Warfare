import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const skip = resolve(root, 'src/sim/game/Roster.ts');

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? tsFiles(p) : p.endsWith('.ts') && p !== skip ? [p] : [];
  });
}

describe('registry boundary', () => {
  it('game logic never reads the client country registry', () => {
    const files = ['src/sim', 'src/net', 'server'].flatMap((d) => tsFiles(resolve(root, d)));
    expect(files.length).toBeGreaterThan(10);
    const bad = files.filter((f) => /\b(getNationDef|getCustomFlag|registeredCustomNations)\(/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
