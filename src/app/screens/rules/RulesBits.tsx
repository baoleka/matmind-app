/**
 * Rules (SPEC §7 "Rules") — small shared pieces: a verdict as a badge (word +
 * glyph, never colour alone), a fact's source line with the official
 * document's link, and the dd/mm/yyyy date the screens print.
 */
import type { Consequence, SourceRef } from '../../../shared/rules/types';
import {
  CircleAlert,
  CircleCheck,
  CircleQuestionMark,
  ExternalLink,
  Icon,
  RotateCcw,
  TriangleAlert,
  X,
  type LucideIcon,
} from '../../ui/icons';
import { Badge, type BadgeVariant } from '../../ui/kit/Badge';
import { isRuleDocId, RULE_DOCS } from './content/docs';
import { CONSEQUENCE_LABEL } from './content/labels';
import { RULES_COPY as COPY } from './rulesCopy';

const LOOK: Readonly<Record<Consequence, { variant: BadgeVariant; icon: LucideIcon }>> = {
  legal: { variant: 'positive', icon: CircleCheck },
  reset: { variant: 'info', icon: RotateCcw },
  notPenalised: { variant: 'warning', icon: CircleAlert },
  penalty: { variant: 'warning', icon: TriangleAlert },
  warningThenDq: { variant: 'warning', icon: TriangleAlert },
  illegal: { variant: 'danger', icon: X },
  dq: { variant: 'danger', icon: X },
  unclear: { variant: 'neutral', icon: CircleQuestionMark },
};

/** A verdict: null = the federation's chart doesn't list it, 'na' = no such division. */
export function VerdictBadge({
  consequence,
  naLabel,
}: {
  consequence: Consequence | null | 'na';
  naLabel?: string;
}) {
  if (consequence === null || consequence === 'na') {
    return (
      <Badge variant="neutral" className="ru-verdict">
        {consequence === 'na' ? (naLabel ?? '—') : COPY.notListed}
      </Badge>
    );
  }
  const look = LOOK[consequence];
  return (
    <Badge variant={look.variant} className="ru-verdict">
      <Icon icon={look.icon} size={16} />
      {CONSEQUENCE_LABEL[consequence]}
    </Badge>
  );
}

/** "IBJJF Rules Book · 6.2.3 M, p. 29" with the document's official link. */
export function SourceLine({ src }: { src: SourceRef }) {
  if (!isRuleDocId(src.doc)) return <p className="ru-source">{src.loc}</p>;
  const doc = RULE_DOCS[src.doc];
  const last = doc.title.lastIndexOf(' ') + 1;
  return (
    <p className="ru-source">
      <a href={doc.url} target="_blank" rel="noopener noreferrer" className="ru-source__link">
        {doc.title.slice(0, last)}
        <span className="ru-source__end">
          {doc.title.slice(last)}
          <Icon icon={ExternalLink} size={16} />
        </span>
      </a>
      <span aria-hidden="true"> · </span>
      {src.loc}
    </p>
  );
}
