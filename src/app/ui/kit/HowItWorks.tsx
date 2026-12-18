/**
 * HowItWorks — what a tool does beyond its one line (SPEC §8): folded, a
 * sentence a line, for whoever wants to know before they use it.
 */
import { Disclosure } from './Disclosure';

export const HOW_IT_WORKS = 'How it works';

export function HowItWorks({ lines }: { lines: readonly string[] }) {
  return (
    <Disclosure label={HOW_IT_WORKS} className="k-how">
      <ul className="k-how__lines">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Disclosure>
  );
}
