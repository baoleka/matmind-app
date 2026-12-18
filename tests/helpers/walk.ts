/**
 * Every directory listing and walk in the tests goes through here
 * (docs-contract fails on a listing a test reaches from fs, or a glob library
 * it imports, anywhere else).
 * A dangling symlink — an editor's lock file (`.#name`), whose target is gone
 * — threw ENOENT in `statSync` or `readFileSync` and failed fifteen walks,
 * then eight one-level listings (adversarial review rounds 8 and 9); a valid
 * one is followed. What vitest collects is listed by vitest's own globber
 * (`vitestFiles`), not imitated (round 10).
 */
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { globSync } from 'tinyglobby';

/**
 * What a walk meets at `path`: 'dir', 'file', or null when there is nothing to
 * stat (a dangling symlink, a link loop). A directory it cannot read is still
 * 'dir': `walkFiles` skips it.
 */
export function entryKind(path: string): 'dir' | 'file' | null {
  try {
    return statSync(path).isDirectory() ? 'dir' : 'file';
  } catch {
    return null;
  }
}

/** A directory's entry names, those with nothing to stat (a lock file) left out. */
export function listDir(dir: string): string[] {
  return readdirSync(dir).filter((name) => entryKind(join(dir, name)) !== null);
}

/**
 * Every file under `dir`, recursively, as paths relative to it with `/`; a
 * directory is entered once by its real path (a link back up the tree is not
 * walked again), and one that cannot be read is skipped. `skip` leaves out a
 * directory by its relative path. For what vitest runs, `vitestFiles`.
 */
export function walkFiles(dir: string, skip: (rel: string) => boolean = () => false): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (rel: string): void => {
    const full = rel === '' ? dir : join(dir, rel);
    let names: string[];
    try {
      const real = realpathSync(full);
      if (seen.has(real)) return;
      seen.add(real);
      names = listDir(full);
    } catch {
      return;
    }
    for (const name of names) {
      const child = rel === '' ? name : `${rel}/${name}`;
      if (entryKind(join(dir, child)) === 'dir') {
        if (!skip(child)) walk(child);
      } else {
        out.push(child);
      }
    }
  };
  walk('');
  return out;
}

/**
 * Every file under `root` as vitest collects its test files: tinyglobby,
 * vitest's own globber (the copy vitest resolves: docs-contract checks it),
 * called as vitest's `globFiles` calls it (`dot`, `ignore`, no directory
 * expansion). So symlinks are followed as vitest follows them, a linked
 * folder under both its names and a link back up the tree once more, and a
 * dangling one (a lock file) is skipped. Paths relative to `root`, with `/`
 * (adversarial review round 10: a walk of our own entered a directory once by
 * its real path, where vitest runs a linked folder's tests under each name).
 */
export function vitestFiles(root: string, ignore: readonly string[]): string[] {
  return globSync('**', { cwd: root, dot: true, ignore: [...ignore], expandDirectories: false });
}
