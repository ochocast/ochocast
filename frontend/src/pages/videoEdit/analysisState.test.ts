import { removeSelectedSilences } from './analysisState';
import { EditSegment } from './editorState';

const segment = (a = 0, b = 20): EditSegment => ({
  key: `${a}-${b}`,
  sourceStart: a,
  sourceEnd: b,
  textLayers: [],
});
const bounds = (segments: EditSegment[]) =>
  segments.map(({ sourceStart, sourceEnd }) => [sourceStart, sourceEnd]);

it('removes the selected silence after reorder and clips text to the two kept sides', () => {
  const first = segment(30, 50),
    second = segment(0, 20);
  second.textLayers = [
    {
      key: 'text',
      content: 'Crossing',
      startOffset: 6,
      duration: 8,
      position: 'bottom',
      color: 'white',
    },
    {
      key: 'removed-text',
      content: 'Only in the silence',
      startOffset: 9,
      duration: 1,
      position: 'bottom',
      color: 'white',
    },
  ];
  const result = removeSelectedSilences(
    [first, second],
    [{ start: 8, end: 12 }],
  );
  expect(result.error).toBeUndefined();
  expect(bounds(result.segments)).toEqual([
    [30, 50],
    [0, 8],
    [12, 20],
  ]);
  expect(result.segments[0]).toBe(first);
  expect(result.segments[1].textLayers).toEqual([
    expect.objectContaining({
      content: 'Crossing',
      startOffset: 6,
      duration: 2,
    }),
  ]);
  expect(result.segments[2].textLayers).toEqual([
    expect.objectContaining({
      content: 'Crossing',
      startOffset: 0,
      duration: 2,
    }),
  ]);
});

it('removes a short silence when both retained passages are long enough', () => {
  const result = removeSelectedSilences(
    [segment(0, 11)],
    [{ start: 5, end: 5.8 }],
  );
  expect(result.error).toBeUndefined();
  expect(bounds(result.segments)).toEqual([
    [0, 5],
    [5.8, 11],
  ]);
});

it('removes the silence across an existing cut without changing passage order', () => {
  const result = removeSelectedSilences(
    [segment(10, 20), segment(0, 10)],
    [{ start: 8, end: 12 }],
  );
  expect(bounds(result.segments)).toEqual([
    [12, 20],
    [0, 8],
  ]);
});

it('trims leading and trailing silence', () => {
  const result = removeSelectedSilences(
    [segment()],
    [
      { start: 18, end: 20 },
      { start: 0, end: 2 },
    ],
  );
  expect(bounds(result.segments)).toEqual([[2, 18]]);
});

it('refuses selections entirely outside kept intervals without replacing local edits', () => {
  const segments = [segment(0, 10), segment(20, 30)];
  const result = removeSelectedSilences(segments, [{ start: 14, end: 16 }]);
  expect(result.error).toBe('outside');
  expect(result.segments).toBe(segments);
});

it('rejects a selection that leaves a passage under five seconds', () => {
  const segments = [segment()];
  const result = removeSelectedSilences(segments, [
    { start: 5, end: 7 },
    { start: 10, end: 12 },
  ]);
  expect(result).toEqual({ segments, error: 'short' });
});

it('preserves the montage when all material would be removed', () => {
  const segments = [segment()];
  const result = removeSelectedSilences(segments, [{ start: 0, end: 20 }]);
  expect(result).toEqual({ segments, error: 'empty' });
});

it('does not exceed 100 retained passages', () => {
  const segments = Array.from({ length: 100 }, (_, i) =>
    segment(i * 20, (i + 1) * 20),
  );
  const result = removeSelectedSilences(segments, [{ start: 8, end: 12 }]);
  expect(result).toEqual({ segments, error: 'limit' });
});

it('never changes anything when no proposal is accepted', () => {
  const segments = [segment()];
  expect(removeSelectedSilences(segments, []).segments).toBe(segments);
});
