/**
 * Before a session (SPEC §7 Rehearse): what to rehearse, how long, which
 * phases, sound and imagery, and Start, docked, so it is in view whatever the
 * cue's length. Presentational: the screen owns the choices.
 */
import { techniqueDisplayName } from '../../../shared/names';
import { masteryLevel } from '../../../shared/srs';
import type { CardEntry } from '../../db/repo';
import { Eye } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { Chip } from '../../ui/kit/Chip';
import { Cue } from '../../ui/kit/Cue';
import { Dock } from '../../ui/kit/Dock';
import { ListRow, RowGlyph } from '../../ui/kit/ListRow';
import { MasteryGlyph } from '../../ui/kit/MasteryGlyph';
import { Screen } from '../../ui/kit/Screen';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { SwitchRow } from '../../ui/kit/SwitchRow';
import { TitledCard } from '../../ui/kit/TitledCard';
import { DEFAULT_TECHNIQUE_TYPE } from '../technique/techniqueLogic';
import { REHEARSE_COPY as COPY } from './rehearseCopy';
import { PHASES, buildTimeline, formatClock, phaseDurationS } from './rehearseLogic';

export interface RehearseSetupProps {
  /** The card to rehearse; null = free practice. */
  chosen: CardEntry | null;
  onPick: () => void;
  quick: boolean;
  onQuick: (quick: boolean) => void;
  phases: readonly number[];
  onTogglePhase: (index: number) => void;
  sound: boolean;
  onSound: () => void;
  imagery: boolean;
  onImagery: (on: boolean) => void;
  onStart: () => void;
  onBack: () => void;
}

export function RehearseSetup({
  chosen,
  onPick,
  quick,
  onQuick,
  phases,
  onTogglePhase,
  sound,
  onSound,
  imagery,
  onImagery,
  onStart,
  onBack,
}: RehearseSetupProps) {
  const cue = chosen?.technique.cue?.trim() ?? '';
  const clock = formatClock(buildTimeline(phases, quick).phaseS);
  return (
    <Screen title={COPY.title} subtitle={COPY.subtitle} back={{ onBack }}>
      <div className="rh-setup">
        <TitledCard title={COPY.technique}>
          <div className="k-titled__rows k-list--wrap">
            {chosen !== null ? (
              <ListRow
                strong
                leading={<CategoryAvatar type={chosen.technique.type ?? DEFAULT_TECHNIQUE_TYPE} />}
                primary={techniqueDisplayName(chosen.technique)}
                secondary={chosen.position.name}
                trailing={
                  <MasteryGlyph status={chosen.status} level={masteryLevel(chosen.srs)} size={20} />
                }
                onClick={onPick}
              />
            ) : (
              <ListRow
                strong
                leading={<RowGlyph icon={Eye} />}
                primary={COPY.freePractice}
                secondary={COPY.freeHint}
                onClick={onPick}
              />
            )}
          </div>
          {cue !== '' && <Cue>{cue}</Cue>}
        </TitledCard>

        <TitledCard
          title={COPY.session}
          aside={<span className="rh-total k-num">{COPY.total(phases.length, clock)}</span>}
        >
          <SegmentedControl
            ariaLabel={COPY.length}
            options={[
              { value: 'full', label: COPY.full },
              { value: 'quick', label: COPY.quick },
            ]}
            value={quick ? 'quick' : 'full'}
            onChange={(value) => onQuick(value === 'quick')}
          />
          {/* The dot is the phase's colour in the session. */}
          <div className="rh-phases" role="group" aria-label={COPY.phases}>
            {PHASES.map((phase, index) => (
              <Chip
                key={phase.name}
                selected={phases.includes(index)}
                onClick={() => onTogglePhase(index)}
              >
                <span className="rh-dot" data-color={phase.legacyColor} aria-hidden="true" />
                {phase.name} · {phaseDurationS(phase, quick)}s
              </Chip>
            ))}
          </div>
          <div className="k-titled__rows">
            <SwitchRow label={COPY.beep} hint={COPY.beepHint} on={sound} onChange={onSound} />
            <SwitchRow
              label={COPY.imagery}
              hint={COPY.imageryHint}
              on={imagery}
              onChange={onImagery}
            />
          </div>
        </TitledCard>
      </div>

      <Dock>
        {phases.length === 0 && (
          <p className="rh-nophase" role="status">
            {COPY.noPhase}
          </p>
        )}
        <Button size="lg" full disabled={phases.length === 0} onClick={onStart}>
          {COPY.start}
        </Button>
      </Dock>
    </Screen>
  );
}
