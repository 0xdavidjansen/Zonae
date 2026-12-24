import { describe, expect, it } from 'vitest';
import { resolveSheetDragOutcome } from './useMobileSheetDrag';

describe('resolveSheetDragOutcome', () => {
  it('minimizes a dismiss-only sheet on downward pull or fast downward flick', () => {
    expect(
      resolveSheetDragOutcome({ deltaY: 95, velocityY: 0.1, canExpand: false, isExpanded: false })
    ).toBe('minimize');
    expect(
      resolveSheetDragOutcome({ deltaY: 32, velocityY: 0.6, canExpand: false, isExpanded: false })
    ).toBe('minimize');
    expect(
      resolveSheetDragOutcome({ deltaY: 40, velocityY: 0.1, canExpand: false, isExpanded: false })
    ).toBe('stay');
    expect(
      resolveSheetDragOutcome({ deltaY: -80, velocityY: -0.7, canExpand: false, isExpanded: false })
    ).toBe('stay');
  });

  it('transitions a 3-state sheet from half view to expand or minimize', () => {
    expect(
      resolveSheetDragOutcome({ deltaY: -70, velocityY: -0.1, canExpand: true, isExpanded: false })
    ).toBe('expand');
    expect(
      resolveSheetDragOutcome({ deltaY: -25, velocityY: -0.6, canExpand: true, isExpanded: false })
    ).toBe('expand');
    expect(
      resolveSheetDragOutcome({ deltaY: 85, velocityY: 0.1, canExpand: true, isExpanded: false })
    ).toBe('minimize');
    expect(
      resolveSheetDragOutcome({ deltaY: 20, velocityY: 0.05, canExpand: true, isExpanded: false })
    ).toBe('stay');
  });

  it('steps down from expanded to half on moderate pull and minimizes on long/fast pull', () => {
    expect(
      resolveSheetDragOutcome({ deltaY: 90, velocityY: 0.2, canExpand: true, isExpanded: true })
    ).toBe('half');
    expect(
      resolveSheetDragOutcome({ deltaY: 260, velocityY: 0.2, canExpand: true, isExpanded: true })
    ).toBe('minimize');
    expect(
      resolveSheetDragOutcome({ deltaY: 110, velocityY: 1.3, canExpand: true, isExpanded: true })
    ).toBe('minimize');
    expect(
      resolveSheetDragOutcome({ deltaY: -50, velocityY: -0.5, canExpand: true, isExpanded: true })
    ).toBe('stay');
  });
});
