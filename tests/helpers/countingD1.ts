/**
 * The real D1, counting every query: a statement's first/all/run/raw, and a
 * batch once (D1 counts a batch as one query against the per-invocation
 * cap). The local binding's statements are proxies (their methods can't be
 * patched), so each one is wrapped and unwrapped again for a batch.
 */
const REAL = Symbol('the real statement');

export function countingD1(inner: D1Database): { db: D1Database; take: () => number } {
  let calls = 0;
  const count = (real: D1PreparedStatement): D1PreparedStatement =>
    ({
      [REAL]: real,
      bind: (...values: unknown[]) => count(real.bind(...values)),
      first: (column?: string) => {
        calls += 1;
        return column === undefined ? real.first() : real.first(column);
      },
      all: () => {
        calls += 1;
        return real.all();
      },
      run: () => {
        calls += 1;
        return real.run();
      },
      raw: () => {
        calls += 1;
        return real.raw();
      },
    }) as unknown as D1PreparedStatement;
  const db = {
    prepare: (query: string) => count(inner.prepare(query)),
    batch: (statements: D1PreparedStatement[]) => {
      calls += 1;
      return inner.batch(
        statements.map((s) => (s as unknown as { [REAL]: D1PreparedStatement })[REAL]),
      );
    },
  } as unknown as D1Database;
  return {
    db,
    take: () => {
      const taken = calls;
      calls = 0;
      return taken;
    },
  };
}
