/**
 * Settings → Stats (SPEC §7; phase4 spec §3.4 S-5..S-7, legacy `--stats`
 * parity): the five figures, the count by SRS status, and the 5 hardest cards
 * by ease, each a way into its page.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router';
import type {
  PositionRow,
  ReviewLogRow,
  SrsStateRow,
  SrsStatus,
  TechniqueRow,
} from '../../../shared/types';
import { getDb } from '../../db/dexie';
import { techniquePath } from '../../nav';
import { Card } from '../../ui/kit/Card';
import { ListRow } from '../../ui/kit/ListRow';
import { MasteryGlyph } from '../../ui/kit/MasteryGlyph';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { SETTINGS_COPY } from './settingsCopy';
import { computeSrsStats, type SrsStats } from './settingsLogic';
import './settings.css';

const STATUS_ORDER: readonly SrsStatus[] = ['due', 'new', 'learning', 'reviewing', 'mastered'];

interface StatsInputs {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  srsStates: SrsStateRow[];
  reviews: ReviewLogRow[];
}

async function loadStatsInputs(): Promise<StatsInputs> {
  const db = getDb();
  const [positions, techniques, srsStates, reviews] = await Promise.all([
    db.table<PositionRow, string>('positions').toArray(),
    db.table<TechniqueRow, string>('techniques').toArray(),
    db.table<SrsStateRow, string>('srs_state').toArray(),
    db.table<ReviewLogRow, string>('review_log').toArray(),
  ]);
  return { positions, techniques, srsStates, reviews };
}

/** One stats tile: a legacy `--stats` label and its value (S-5). */
export interface StatTile {
  label: string;
  value: string;
}

/** The five legacy `--stats` figures, in the legacy order (S-5). */
export function statTiles(stats: SrsStats): StatTile[] {
  return [
    { label: 'Total cards', value: String(stats.totalCards) },
    { label: 'Reviewed at least once', value: String(stats.reviewedAtLeastOnce) },
    { label: 'Total reviews logged', value: String(stats.totalReviews) },
    {
      label: 'Average quality',
      value: stats.avgQuality === null ? '—' : stats.avgQuality.toFixed(1),
    },
    { label: 'Average ease', value: stats.avgEase === null ? '—' : stats.avgEase.toFixed(2) },
  ];
}

/**
 * What stands in until the first read: a deck in use, so its figures take the
 * room the real ones will and what is under them keeps its place (but for one
 * line, where a count of three digits wraps the counts by status). None of it
 * is seen (settings.css, `.st-await`).
 */
const AWAITED: SrsStats = {
  totalCards: 0,
  reviewedAtLeastOnce: 0,
  totalReviews: 0,
  avgQuality: null,
  avgEase: null,
  byStatus: { due: 10, new: 10, learning: 10, reviewing: 10, mastered: 10 },
  hardest: [1, 2, 3, 4, 5].map((n) => ({
    techniqueId: `awaited-${n}`,
    name: '…',
    ease: 0,
    status: 'new',
    level: 0,
  })),
};

/**
 * The five figures as tiles in a two-column grid (the first, the card count,
 * spans both), the count by SRS status as glyph + word + number, then the 5
 * hardest — each with its ease (the stop says how well it is known).
 */
export function SettingsStats({
  stats: read,
  onOpenTechnique,
}: {
  /** `null` while the live query loads. */
  stats: SrsStats | null;
  onOpenTechnique: (techniqueId: string) => void;
}) {
  const waiting = read === null;
  const stats = read ?? AWAITED;
  return (
    <>
      <section className={waiting ? 'st-await' : undefined} aria-busy={waiting || undefined}>
        <SectionLabel as="h2">{SETTINGS_COPY.stats}</SectionLabel>
        <Card>
          <dl className="st-stats">
            {statTiles(stats).map((tile) => (
              <div key={tile.label} className="st-stat">
                <dt className="st-stat__label">{tile.label}</dt>
                <dd className="st-stat__value k-num">{tile.value}</dd>
              </div>
            ))}
          </dl>
          <ul className="st-mastery" aria-label="Cards by mastery">
            {STATUS_ORDER.map((status) => (
              <li key={status} className="st-mastery__chip">
                <MasteryGlyph status={status} label />
                <span className="st-mastery__count k-num">{stats.byStatus[status]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>
      {stats.hardest.length > 0 && (
        <section className={waiting ? 'st-await st-await--all' : undefined}>
          <SectionLabel as="h2">{SETTINGS_COPY.hardest}</SectionLabel>
          <Card padding="none">
            {stats.hardest.map((h) => (
              <ListRow
                key={h.techniqueId}
                leading={<MasteryGlyph status={h.status} level={h.level} size={20} />}
                primary={h.name}
                trailing={<span className="k-num st-ease">{h.ease.toFixed(2)}</span>}
                onClick={() => onOpenTechnique(h.techniqueId)}
              />
            ))}
          </Card>
        </section>
      )}
    </>
  );
}

export function StatsSection() {
  const navigate = useNavigate();
  const inputs = useLiveQuery(loadStatsInputs, []);
  const stats =
    inputs === undefined
      ? null
      : computeSrsStats(
          inputs.positions,
          inputs.techniques,
          inputs.srsStates,
          inputs.reviews,
          new Date().toISOString(),
        );
  return <SettingsStats stats={stats} onOpenTechnique={(id) => void navigate(techniquePath(id))} />;
}
