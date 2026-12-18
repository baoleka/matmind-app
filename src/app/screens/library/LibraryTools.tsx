/**
 * The deck's upkeep (SPEC §7 Library): "Find duplicates" and "Check
 * formatting", one card at the end of the whole list, never of a search. Each
 * row opens its check as a sheet. Light on purpose: only the words and the
 * lazy wrappers load with the Library.
 */
import { useId, useState } from 'react';
import { CopyCheck, ListOrdered } from '../../ui/icons';
import { Card } from '../../ui/kit/Card';
import { ListRow, RowGlyph } from '../../ui/kit/ListRow';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { DECK_COPY } from '../dedup/deckCopy';
import { LazyDeckCheckSheet } from '../dedup/LazyDeckCheckSheet';
import { FORMAT_COPY } from '../format/formatCopy';
import { LazyFormatCheckSheet } from '../format/LazyFormatCheckSheet';

export function LibraryTools() {
  const [open, setOpen] = useState<'duplicates' | 'format' | null>(null);
  const headingId = useId();
  const close = (): void => setOpen(null);
  return (
    <section aria-labelledby={headingId}>
      <SectionLabel as="h2" id={headingId}>
        Tools
      </SectionLabel>
      <Card padding="none">
        <ListRow
          leading={<RowGlyph icon={CopyCheck} />}
          primary={DECK_COPY.findDuplicates}
          secondary={DECK_COPY.entry}
          onClick={() => setOpen('duplicates')}
        />
        <ListRow
          leading={<RowGlyph icon={ListOrdered} />}
          primary={FORMAT_COPY.checkFormatting}
          secondary={FORMAT_COPY.entry}
          onClick={() => setOpen('format')}
        />
      </Card>
      <LazyDeckCheckSheet open={open === 'duplicates'} onClose={close} />
      <LazyFormatCheckSheet open={open === 'format'} onClose={close} />
    </section>
  );
}
