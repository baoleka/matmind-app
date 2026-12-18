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
 * The five figures as tiles in a two-column grid (the first, the card count,
 * spans both), the count by SRS status as glyph + word + number, then the 5
 * hardest — each with its ease (the stop says how well it is known).
 */
export function SettingsStats({
  stats,
  onOpenTechnique,
}: {
  /** `null` while the live query loads. */
  stats: SrsStats | null;
  onOpenTechnique: (techniqueId: string) => void;
}) {
  return (
    <>
      <section>
        <SectionLabel as="h2">{SETTINGS_COPY.stats}</SectionLabel>
        <Card>
          {stats === null ? (
            <p className="st-note">Loading…</p>
          ) : (
            <>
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
            </>
          )}
        </Card>
      </section>
      {stats !== null && stats.hardest.length > 0 && (
        <section>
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
