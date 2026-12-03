import { EditSegment, localKey, roundHundredth } from './editorState';

export type SilenceRange = { start: number; end: number };
export type CutApplication = {
  segments: EditSegment[];
  error?: 'outside' | 'short' | 'limit' | 'texts' | 'empty';
};

/** Subtracts selected silences from the kept source intervals in montage order. */
export function removeSelectedSilences(
  segments: EditSegment[],
  proposed: SilenceRange[],
): CutApplication {
  if (!proposed.length) return { segments };
  const silences = proposed
    .map(({ start, end }) => ({
      start: roundHundredth(start),
      end: roundHundredth(end),
    }))
    .sort((a, b) => a.start - b.start);
  const overlaps = (s: EditSegment, { start, end }: SilenceRange) =>
    start < s.sourceEnd && end > s.sourceStart;
  if (
    silences.some(
      (range) =>
        !Number.isFinite(range.start) ||
        !Number.isFinite(range.end) ||
        range.start < 0 ||
        range.end <= range.start ||
        !segments.some((segment) => overlaps(segment, range)),
    )
  )
    return { segments, error: 'outside' };

  const remaining: EditSegment[] = [];
  for (const segment of segments) {
    const affected = silences.filter((range) => overlaps(segment, range));
    if (!affected.length) {
      remaining.push(segment);
      continue;
    }

    const kept: SilenceRange[] = [];
    let position = segment.sourceStart;
    for (const { start, end } of affected) {
      if (start > position) kept.push({ start: position, end: start });
      position = Math.max(position, end);
    }
    if (position < segment.sourceEnd)
      kept.push({ start: position, end: segment.sourceEnd });
    if (kept.some(({ start, end }) => end - start < 5 - 1e-6))
      return { segments, error: 'short' };

    for (const [index, { start, end }] of kept.entries()) {
      const fragmentStart = start - segment.sourceStart;
      const fragmentEnd = end - segment.sourceStart;
      const textLayers = segment.textLayers.flatMap((text) => {
        const textEnd = text.startOffset + text.duration;
        const from = Math.max(fragmentStart, text.startOffset);
        const to = Math.min(fragmentEnd, textEnd);
        const clipped = from > text.startOffset || to < textEnd;
        if (to <= from || (clipped && to - from < 0.5 - 1e-6)) return [];
        return [
          {
            ...text,
            key: localKey(),
            startOffset: from - fragmentStart,
            duration: to - from,
          },
        ];
      });
      if (textLayers.length > 10) return { segments, error: 'texts' };
      remaining.push({
        key: index === 0 ? segment.key : localKey(),
        sourceStart: start,
        sourceEnd: end,
        textLayers,
      });
    }
  }
  if (!remaining.length) return { segments, error: 'empty' };
  if (remaining.length > 100) return { segments, error: 'limit' };
  return { segments: remaining };
}
