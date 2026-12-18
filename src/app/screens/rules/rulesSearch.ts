/**
 * Rules (SPEC §7 "Rules") — finding something in them by its words: the
 * techniques a "Can I…?" query names, and the pages of the section as the
 * app's search lists them. Names and keywords only: the search loads this
 * without a single verdict.
 */
import { EXPLAINER_TOPICS } from '../../../shared/rules/curriculum';
import { ORG_IDS, TECH_CLASSES, type TechClass } from '../../../shared/rules/types';
import { rulesCanIPath } from '../../nav';
import { ORG_NAME, ORG_RULESET, TECH_KEYWORDS, TECH_NAME, TOPIC_NAME } from './content/labels';
import { RULES_COPY } from './rulesCopy';

const normalise = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** `text` as a literal inside a regular expression. */
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `query` holds `text` as whole words, its last word perhaps in the plural. */
const holdsWords = (query: string, text: string): boolean =>
  new RegExp(`(^| )${escapeRe(text)}(e?s)?( |$)`).test(query);

/** A plural query's singular forms ("twisters" → "twister"); none for 3 letters or fewer. */
const singulars = (query: string): string[] => {
  if (query.length <= 3) return [];
  const out: string[] = [];
  if (query.endsWith('es')) out.push(query.slice(0, -2));
  if (query.endsWith('s')) out.push(query.slice(0, -1));
  return out;
};

/**
 * The techniques a "Can I…?" query names (all of them for an empty query):
 * - typing the start of a name or keyword ("kne" finds the knee bar);
 * - one word typed that starts a word of a keyword ("basami", "squeeze");
 * - a query holding a name or keyword as WHOLE words, plural or not ("are
 *   heel hooks legal"), or a plural whose singular starts one ("twisters").
 * A word inside a name never matches alone ("choke" is not the spinal lock
 * "without a choke"; "chokes" no more), and the keywords stay specific:
 * "half nelson", "arm triangle squeeze", "jump to single leg x",
 * "headlock", "single leg x" or "scissor sweep" name nothing (reviews s36,
 * s3, s4 and the facts' round 3).
 * A whole name typed (the app's search opens the hub on one) comes first: "Toe
 * hold pushing the foot outward" holds the plain toe hold's name too.
 */
export function searchTechniques(query: string): TechClass[] {
  const q = normalise(query);
  if (q === '') return [...TECH_CLASSES];
  const oneWord = !q.includes(' ');
  const stems = singulars(q);
  const found = TECH_CLASSES.filter((tech) => {
    const keys = TECH_KEYWORDS[tech].map(normalise);
    const texts = [normalise(TECH_NAME[tech]), ...keys];
    return (
      texts.some((t) => t.startsWith(q) || holdsWords(q, t)) ||
      (oneWord &&
        keys.some((k) =>
          k.split(' ').some((w) => w.startsWith(q) || stems.some((p) => w === p)),
        )) ||
      stems.some((p) => texts.some((t) => t === p || t.startsWith(`${p} `)))
    );
  });
  const named = found.find((tech) => normalise(TECH_NAME[tech]) === q);
  return named === undefined ? found : [named, ...found.filter((tech) => tech !== named)];
}

// ─── The section's pages, for the app's search ───────────────────────────────

export interface RulePage {
  /** Stable across versions (the search remembers it). */
  key: string;
  kind: 'technique' | 'topic' | 'book' | 'compare';
  name: string;
  /** The quiet line under the name: what opens. */
  hint: string;
  /** Other words it is found by. */
  words: readonly string[];
  to: string;
}

/** A technique's page key: what "Can I…?" finds, as a page. */
export const techniquePageKey = (tech: TechClass): string => `tech:${tech}`;

const ABOUT_RULES = 'Rules';

/** Every technique the rules name, then the section's own pages. */
export const RULE_PAGES: readonly RulePage[] = [
  ...TECH_CLASSES.map((tech): RulePage => ({
    key: techniquePageKey(tech),
    kind: 'technique',
    name: TECH_NAME[tech],
    hint: RULES_COPY.canIAsk,
    words: TECH_KEYWORDS[tech],
    to: rulesCanIPath(TECH_NAME[tech]),
  })),
  ...EXPLAINER_TOPICS.map((topic): RulePage => ({
    key: `topic:${topic}`,
    kind: 'topic',
    name: TOPIC_NAME[topic],
    hint: RULES_COPY.hardCalls,
    words: [ABOUT_RULES],
    to: `/rules/topic/${topic}`,
  })),
  ...ORG_IDS.map((org): RulePage => ({
    key: `book:${org}`,
    kind: 'book',
    name: ORG_NAME[org],
    hint: ORG_RULESET[org],
    words: [ABOUT_RULES, RULES_COPY.rulebooks],
    to: `/rules/${org}`,
  })),
  {
    key: 'compare',
    kind: 'compare',
    name: RULES_COPY.compareTitle,
    hint: RULES_COPY.compareHint,
    words: [ABOUT_RULES],
    to: '/rules/compare',
  },
];
