/**
 * The perf harness's synthetic graph (Phase 5 spec §2.2) — pure and
 * deterministic: a seeded xorshift, never `Math.random` or the clock, so
 * `tests/perf-synthetic.test.ts` can pin it against the real row shapes and
 * `buildGraphView`.
 *
 * Default shape (plan §1.1 / §8: ≤ 300 nodes / 600 edges):
 * - 40 positions `perf_pos_00 … perf_pos_39`, `kind: 'position'`, spread over
 *   8 layers of a DAG: one connected component, no cycles, a few hubs with
 *   in / out ≥ 5, and exactly one sink (the last layer holds only it);
 * - 260 techniques `perf_tech_000 …`, 7 / 6 per position alternately,
 *   `in_gameplan: 1`; `leads_to` on 40 % of them, holding the target
 *   position's DISPLAY NAME (what `deriveMetaEdges` resolves); `priority: 1`
 *   on 25 %, `gi_only: 1` on 15 %, `type` cycled through the categories;
 * - one `srs_state` row per technique, cycled through all five `srsStatus`
 *   buckets relative to `now`, with a spread of `last_review`.
 *
 * Every id starts with `perf_`: never a real id, trivially deletable.
 * `PERF_SEARCH_TERM` matches exactly 80 technique names (scenario S6).
 */

/** The search term scenario S6 types: it matches 80 of the 260 technique names. */
export const PERF_SEARCH_TERM = 'hook';

/** Fixed timestamp for created_at / updated_at and the default `now`. */
export const PERF_BASE_ISO = '2026-01-01T00:00:00.000Z';

const TECH_TYPES = ['sweep', 'pass', 'submission', 'transition', 'escape', 'takedown', 'other'];
const POSITION_TYPES = ['guard', 'top', 'bottom'];
const SRS_BUCKETS = ['new', 'due', 'learning', 'reviewing', 'mastered'];
/** None of these contain PERF_SEARCH_TERM. */
const FAMILIES = ['Grip', 'Frame', 'Wedge'];
const MOVES = [
  'cross collar entry',
  'knee shield pass',
  'far arm control',
  'shin to shin',
  'wrist control',
  'ankle pick',
  'lapel feed',
];
const DAY_MS = 86_400_000;
/** Layer count of the DAG (the sink's layer included). */
const MAX_LAYERS = 8;
/** Share of techniques that carry a `leads_to`. */
const LEADS_SHARE = 0.4;

/** xorshift32 in [0, 1) — the only randomness in here. */
function rng(seed) {
  let x = seed >>> 0 || 0x9e3779b9;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 0x100000000;
  };
}

const pad = (n, width) => String(n).padStart(width, '0');

/** Layer sizes: the last layer is the single sink, the rest spread evenly. */
function layerSizes(count) {
  const layers = Math.min(MAX_LAYERS, count);
  const rest = count - 1;
  const inner = layers - 1;
  const sizes = [];
  for (let l = 0; l < inner; l++) {
    sizes.push(Math.floor(rest / inner) + (l < rest % inner ? 1 : 0));
  }
  sizes.push(1);
  return sizes;
}

/**
 * @param {{ positions?: number, perPosition?: number, seed?: number, now?: string }} [opts]
 *   `perPosition` is the larger of the alternating 7 / 6 technique counts;
 *   `now` (ISO) anchors the srs buckets — pass the run's clock.
 */
export function buildSyntheticGraph({
  positions: positionCount = 40,
  perPosition = 7,
  seed = 1,
  now = PERF_BASE_ISO,
} = {}) {
  if (positionCount < 2) throw new Error('buildSyntheticGraph needs at least 2 positions');
  if (perPosition < 2) throw new Error('buildSyntheticGraph needs perPosition >= 2');
  const random = rng(seed);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error(`buildSyntheticGraph: bad now ${now}`);

  // ── Positions, by layer ────────────────────────────────────────────────────
  const positions = [];
  const layers = [];
  const layerOf = [];
  for (const size of layerSizes(positionCount)) {
    const layer = [];
    for (let r = 0; r < size; r++) {
      const i = positions.length;
      positions.push({
        id: `perf_pos_${pad(i, 2)}`,
        name: `Perf pos ${pad(i, 2)}`,
        kind: 'position',
        type: POSITION_TYPES[i % POSITION_TYPES.length],
        notes_md: '',
        sort_order: i,
        created_at: PERF_BASE_ISO,
        updated_at: PERF_BASE_ISO,
        deleted_at: null,
      });
      layerOf.push(layers.length);
      layer.push(i);
    }
    layers.push(layer);
  }
  const last = layers.length - 1;
  const slots = positions.map((_, i) => perPosition - (i % 2));

  // ── leads_to edges (source position index → target position index) ────────
  const edges = positions.map(() => []);
  const addEdge = (s, t) => {
    if (edges[s].length >= slots[s]) return false;
    edges[s].push(t);
    return true;
  };
  const hasEdge = (s, t) => edges[s].includes(t);
  // Every non-sink reaches the next layer; every non-source is reached.
  for (let l = 0; l < last; l++) {
    const next = layers[l + 1];
    layers[l].forEach((s, r) => addEdge(s, next[r % next.length]));
  }
  for (let l = 1; l <= last; l++) {
    const prev = layers[l - 1];
    layers[l].forEach((t, r) => {
      if (!edges.some((out) => out.includes(t))) addEdge(prev[r % prev.length], t);
    });
  }
  // Hubs: one position fans out to all of the next layer, one collects all
  // of the previous layer (the sink already collects its whole layer).
  if (last >= 3) {
    const outHub = layers[1][0];
    for (const t of layers[2]) if (!hasEdge(outHub, t)) addEdge(outHub, t);
    const inHub = layers[Math.min(4, last - 1)][0];
    for (const s of layers[layerOf[inHub] - 1]) if (!hasEdge(s, inHub)) addEdge(s, inHub);
  }
  // Fill up to 40 % of techniques with NEW forward edges one or two layers
  // on, so the meta-edges (deduplicated per position pair) stay ≈ that count.
  const techniqueTotal = slots.reduce((sum, n) => sum + n, 0);
  const target = Math.round(techniqueTotal * LEADS_SHARE);
  let placed = edges.reduce((sum, out) => sum + out.length, 0);
  for (let guard = 0; placed < target && guard < techniqueTotal * 50; guard++) {
    const s = Math.floor(random() * positionCount);
    const l = layerOf[s];
    if (l === last) continue;
    const hop = Math.min(last, l + 1 + Math.floor(random() * 2));
    const layer = layers[hop];
    const t = layer[Math.floor(random() * layer.length)];
    if (!hasEdge(s, t) && addEdge(s, t)) placed += 1;
  }

  // ── Techniques + srs_state ─────────────────────────────────────────────────
  const techniques = [];
  const srsState = [];
  positions.forEach((position, i) => {
    // Which of this position's technique slots carry its edges (seeded shuffle).
    const order = Array.from({ length: slots[i] }, (_, j) => j);
    for (let j = order.length - 1; j > 0; j--) {
      const k = Math.floor(random() * (j + 1));
      [order[j], order[k]] = [order[k], order[j]];
    }
    const leadsAt = new Map(edges[i].map((t, e) => [order[e], positions[t].name]));
    for (let j = 0; j < slots[i]; j++) {
      const k = techniques.length;
      const family = k % 13 < 4 ? 'Hook' : FAMILIES[k % FAMILIES.length];
      const id = `perf_tech_${pad(k, 3)}`;
      techniques.push({
        id,
        position_id: position.id,
        name: `${family} ${MOVES[k % MOVES.length]} ${pad(i, 2)}.${j}`,
        type: TECH_TYPES[k % TECH_TYPES.length],
        leads_to: leadsAt.get(j) ?? null,
        trigger: null,
        priority: k % 4 === 0 ? 1 : null,
        cue: null,
        gi_only: k % 20 < 3 ? 1 : 0,
        in_gameplan: 1,
        notes_md: '',
        sort_order: j,
        created_at: PERF_BASE_ISO,
        updated_at: PERF_BASE_ISO,
        deleted_at: null,
      });
      srsState.push(srsRow(id, SRS_BUCKETS[k % SRS_BUCKETS.length], nowMs, random));
    }
  });

  return { positions, techniques, srs_state: srsState };
}

/** One srs_state row in `bucket` at `nowMs` (see `srsStatus` in src/shared/srs.ts). */
function srsRow(techniqueId, bucket, nowMs, random) {
  const between = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
  const iso = (ms) => new Date(ms).toISOString();
  const row = {
    technique_id: techniqueId,
    ease_factor: Math.round((1.3 + random() * 1.4) * 100) / 100,
    interval_days: 0,
    repetitions: 0,
    next_review: iso(nowMs),
    last_review: null,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: PERF_BASE_ISO,
  };
  if (bucket === 'new') return row;
  // due: next_review in the past; the others: in the future, by interval band.
  const [reps, interval] =
    bucket === 'due'
      ? [between(1, 4), between(1, 30)]
      : bucket === 'learning'
        ? [between(1, 2), between(1, 6)]
        : bucket === 'reviewing'
          ? [between(3, 5), between(7, 21)]
          : [between(5, 9), between(22, 90)];
  const nextMs =
    bucket === 'due' ? nowMs - between(1, 5) * DAY_MS : nowMs + between(1, interval) * DAY_MS;
  return {
    ...row,
    interval_days: interval,
    repetitions: reps,
    next_review: iso(nextMs),
    last_review: iso(nextMs - interval * DAY_MS),
  };
}
