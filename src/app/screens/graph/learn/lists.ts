/**
 * The map's lists (SPEC §7; ported from the legacy `_js_quick_nav`): what each
 * tab of QuickNav.tsx holds — PURE. Apart from graphLogic.ts, which the map's
 * first view loads: the lists come with their panel.
 *
 * `gaps` and `tonight` (Phase 2 spec §3.11) render from their own pure models
 * (learn/gaps.ts `gapItems`, learn/tonight.ts `tonightModel`), not from a flat
 * node list: `quickNavItems` excludes them.
 */
import type { GraphNodeInfo } from '../graphData';
import type { QuickNavMode } from '../graphLogic';

/** The flat-list tabs `quickNavItems` serves. */
export type QuickNavListMode = Exclude<QuickNavMode, 'all' | 'gaps' | 'tonight'>;

export const QUICK_NAV_TABS: readonly { mode: QuickNavMode; label: string }[] = [
  { mode: 'due', label: 'Due' },
  { mode: 'weak', label: 'Weak' },
  { mode: 'new', label: 'New' },
  { mode: 'agame', label: 'A-Game' },
  { mode: 'nogi', label: 'No-Gi' },
  { mode: 'all', label: 'All' },
  { mode: 'gaps', label: 'Gaps' },
  { mode: 'tonight', label: 'Tonight' },
];

/**
 * Empty-list messages: the legacy five verbatim, plus Tonight's when there is
 * nothing to suggest (REQ-tonight-2). Gaps has none: its three groups always
 * render, each saying so in its own line when empty (REQ-gaps-2, QuickNav
 * `GAP_EMPTY`); All (grouped by position) says "No techniques." itself.
 */
export const QUICK_NAV_EMPTY: Record<Exclude<QuickNavMode, 'all' | 'gaps'>, string> = {
  due: 'Nothing due for review!',
  weak: 'No weak spots detected.',
  new: 'All techniques have been studied.',
  agame: 'No A-game techniques set.',
  nogi: 'No no-gi techniques.',
  tonight: 'Nothing to suggest yet. Capture a technique.',
};

export interface QuickNavGroup {
  positionId: string;
  positionName: string;
  items: GraphNodeInfo[];
}

/**
 * Flat quick-nav lists (every mode except 'all', 'gaps' and 'tonight'):
 * - due: dueToday techniques sorted by next_review (most overdue first)
 * - weak: ease < 2.0 and not new, sorted ascending ease
 * - new: techniques not yet studied (status new / no srs row)
 * - agame: priority-1 techniques
 * - nogi: techniques excluding gi-only
 * (Legacy's `new` filter also swept in srs-less positions — an artifact of
 * its NOTES_DATA shape; lists here are techniques only, per the README's
 * documented intent.)
 */
export function quickNavItems(
  mode: QuickNavListMode,
  nodes: ReadonlyMap<string, GraphNodeInfo>,
): GraphNodeInfo[] {
  const techniques = [...nodes.values()].filter((n) => n.kind === 'option');
  switch (mode) {
    case 'due':
      return techniques
        .filter((n) => n.srs !== null && n.srs.dueToday)
        .sort((a, b) => (a.srs?.nextReview ?? '').localeCompare(b.srs?.nextReview ?? ''));
    case 'weak':
      return techniques
        .filter((n) => n.srs !== null && n.srs.easeFactor < 2.0 && n.srs.status !== 'new')
        .sort((a, b) => (a.srs?.easeFactor ?? 0) - (b.srs?.easeFactor ?? 0));
    case 'new':
      return techniques.filter((n) => n.srs === null || n.srs.status === 'new');
    case 'agame':
      return techniques.filter((n) => n.priority === 1);
    case 'nogi':
      return techniques.filter((n) => !n.giOnly);
  }
}

/** 'All' mode: every technique grouped by position, in graph order. */
export function quickNavGroups(nodes: ReadonlyMap<string, GraphNodeInfo>): QuickNavGroup[] {
  const groups: QuickNavGroup[] = [];
  for (const node of nodes.values()) {
    if (node.kind !== 'position') continue;
    groups.push({
      positionId: node.id,
      positionName: node.name,
      items: node.children
        .map((id) => nodes.get(id))
        .filter((child): child is GraphNodeInfo => child !== undefined),
    });
  }
  return groups;
}
