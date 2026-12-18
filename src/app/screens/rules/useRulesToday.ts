/**
 * Today's Rules card's data (SPEC §7 Today, "Rules"): its OWN live query —
 * this device's rule answers, and the off-mat rows from this week on (the
 * competitions and the athlete profile live there) — folded into what the
 * card needs: the drill's counts (the hub's own `drillCounts`, so they never
 * disagree) and the next competition the app teaches. Today's screen keeps
 * its one live query; this one lives with the card.
 *
 * Light on purpose: the rules model (`rulesPlan` and the question bank
 * behind it, ~29 kB) is IMPORTED LAZILY — Today opens without it, and the
 * card (shown only when something is due or a competition is near) appears
 * once it has landed. The rules' wording (content/*) is never reached.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { localDayKey, weekKey } from '../../../shared/day';
import { foldOffmat } from '../../../shared/offmatWeek';
import { answersByItem } from '../../../shared/rules/progress';
import { readRulesProfile } from '../../../shared/rules/profile';
import { loadOffmatRowsFrom } from '../../db/offmat';
import { loadRuleAnswers } from '../../db/rules';
import { rulesNewPerSession } from './rulesPrefs';
import type { DrillCounts, NextComp } from './rulesPlan';

export interface RulesToday {
  /** What the next drill session holds (due includes the questions whose rule changed). */
  counts: DrillCounts;
  /** The nearest competition the app teaches, today to 21 days ahead. */
  next: NextComp | null;
  /** When the next question comes due: Today's clock wakes then (review s3). */
  nextDue: string | null;
}

type RulesPlan = typeof import('./rulesPlan');

/** The module once loaded (later mounts start with it). */
let loadedPlan: RulesPlan | null = null;

/** The rules model, imported on first use; null until it lands (or if it can't). */
function useRulesPlan(): RulesPlan | null {
  const [plan, setPlan] = useState<RulesPlan | null>(loadedPlan);
  useEffect(() => {
    if (plan !== null) return;
    let live = true;
    import('./rulesPlan')
      .then((module) => {
        loadedPlan = module;
        if (live) setPlan(module);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [plan]);
  return plan;
}

/** undefined while the first read (or the rules model) lands. */
export function useRulesToday(now: Date): RulesToday | undefined {
  const todayKey = localDayKey(now);
  const monday = weekKey(todayKey);
  const newLimit = rulesNewPerSession.use();
  const plan = useRulesPlan();
  const rows = useLiveQuery(
    () => Promise.all([loadRuleAnswers(), loadOffmatRowsFrom(monday)]),
    [monday],
  );
  const nowIso = now.toISOString();
  return useMemo(() => {
    if (rows === undefined || plan === null) return undefined;
    const [answers, offmatRows] = rows;
    const next = plan.nextCompetition(foldOffmat(offmatRows), todayKey);
    const items = plan.drillItems(
      readRulesProfile(offmatRows),
      plan.divisionYear(next, todayKey),
      null,
    );
    const byItem = answersByItem(answers);
    return {
      counts: plan.drillCounts(items, byItem, nowIso, newLimit),
      next,
      nextDue: plan.drillNextDue(items, byItem, nowIso),
    };
  }, [rows, plan, todayKey, nowIso, newLimit]);
}
