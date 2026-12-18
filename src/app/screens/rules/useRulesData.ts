/**
 * Rules (SPEC §7 "Rules") — the screen's data: this device's answers and its
 * off-mat rows (the athlete profile and the competitions live there), read
 * in ONE live query and folded once per change.
 */
import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { loadOffmatRows } from '../../db/offmat';
import { loadRuleAnswers } from '../../db/rules';
import { foldOffmat, type OffmatData } from '../../../shared/offmatWeek';
import { answersByItem, type RuleAnswer } from '../../../shared/rules/progress';
import { readRulesProfile } from '../../../shared/rules/profile';
import type { RulesProfile } from '../../../shared/rules/types';

export interface RulesData {
  answers: ReadonlyMap<string, readonly RuleAnswer[]>;
  offmat: OffmatData;
  /** null until the athlete sets a belt. */
  profile: RulesProfile | null;
}

async function loadRulesRows() {
  const [answers, offmat] = await Promise.all([loadRuleAnswers(), loadOffmatRows()]);
  return { answers, offmat };
}

/** The folded data, or undefined while the first read is in flight. */
export function useRulesData(): RulesData | undefined {
  const rows = useLiveQuery(loadRulesRows, []);
  return useMemo(
    () =>
      rows === undefined
        ? undefined
        : {
            answers: answersByItem(rows.answers),
            offmat: foldOffmat(rows.offmat),
            profile: readRulesProfile(rows.offmat),
          },
    [rows],
  );
}
