import { useCallback, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { isMobileViewport } from './useIsMobile';

export type SheetSnapOutcome = 'stay' | 'minimize' | 'half' | 'expand';

export interface SheetDragDecisionInput {
  deltaY: number;
  velocityY: number; // px/ms, positive = downward
  canExpand: boolean;
  isExpanded: boolean;
}

const DRAG_ACTIVATION_PX = 8;

export function resolveSheetDragOutcome({
  deltaY,
  velocityY,
  canExpand,
  isExpanded,
}: SheetDragDecisionInput): SheetSnapOutcome {
  if (!canExpand) {
    if (deltaY >= 80 || (velocityY > 0.45 && deltaY > 24)) {
      return 'minimize';
    }
    return 'stay';
  }

  if (isExpanded) {
    if (deltaY >= 240 || (velocityY > 1.15 && deltaY > 95)) {
      return 'minimize';
    }
    if (deltaY >= 65 || (velocityY > 0.42 && deltaY > 22)) {
      return 'half';
    }
    return 'stay';
  }

  // Half-height state
  if (deltaY <= -55 || (velocityY < -0.42 && deltaY < -20)) {
    return 'expand';
  }
  if (deltaY >= 75 || (velocityY > 0.45 && deltaY > 24)) {
    return 'minimize';
  }
  return 'stay';
}

interface UseMobileSheetDragOptions {
  canExpand?: boolean;
  isExpanded?: boolean;
  onMinimize: () => void;
  onSetExpanded?: (expanded: boolean) => void;
}

interface DragState {
  active: boolean;
  deltaY: number;
}

export function useMobileSheetDrag({
  canExpand = false,
  isExpanded = false,
  onMinimize,
  onSetExpanded,
}: UseMobileSheetDragOptions) {
  const [drag, setDrag] = useState<DragState>({ active: false, deltaY: 0 });
  const pointerIdRef = useRef<number | null>(null);
  const startYRef = useRef(0);
  const lastYRef = useRef(0);
  const lastTimeRef = useRef(0);
  const velocityYRef = useRef(0);
  const hasMovedRef = useRef(false);
  const suppressNextClickRef = useRef(false);

  const handlePointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (!e.isPrimary || !isMobileViewport()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    pointerIdRef.current = e.pointerId;
    startYRef.current = e.clientY;
    lastYRef.current = e.clientY;
    lastTimeRef.current = e.timeStamp || performance.now();
    velocityYRef.current = 0;
    hasMovedRef.current = false;
  }, []);

  const handlePointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;

    const dy = e.clientY - startYRef.current;
    if (!hasMovedRef.current) {
      if (Math.abs(dy) < DRAG_ACTIVATION_PX) return;
      hasMovedRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if capture is unavailable
      }
    }

    const now = e.timeStamp || performance.now();
    const dt = now - lastTimeRef.current;
    if (dt > 0) {
      const instantV = (e.clientY - lastYRef.current) / dt;
      velocityYRef.current = velocityYRef.current * 0.4 + instantV * 0.6;
      lastYRef.current = e.clientY;
      lastTimeRef.current = now;
    }

    setDrag({ active: true, deltaY: dy });
  }, []);

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      if (pointerIdRef.current !== e.pointerId) return;
      pointerIdRef.current = null;

      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }

      if (!hasMovedRef.current) {
        return;
      }

      const dy = e.clientY - startYRef.current;
      const v = velocityYRef.current;
      hasMovedRef.current = false;
      suppressNextClickRef.current = true;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 260);

      setDrag({ active: false, deltaY: 0 });

      if (cancelled) return;

      const outcome = resolveSheetDragOutcome({
        deltaY: dy,
        velocityY: v,
        canExpand,
        isExpanded,
      });

      if (outcome === 'minimize') {
        onMinimize();
      } else if (outcome === 'expand') {
        onSetExpanded?.(true);
      } else if (outcome === 'half') {
        onSetExpanded?.(false);
      }
    },
    [canExpand, isExpanded, onMinimize, onSetExpanded]
  );

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => finishDrag(e, false),
    [finishDrag]
  );

  const handlePointerCancel = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => finishDrag(e, true),
    [finishDrag]
  );

  const consumeJustDragged = useCallback(() => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return true;
    }
    return false;
  }, []);

  let sheetDragStyle: CSSProperties | undefined;
  if (drag.active) {
    if (drag.deltaY >= 0) {
      sheetDragStyle = {
        transform: `translateY(${Math.round(drag.deltaY)}px)`,
        transition: 'none',
      };
    } else if (canExpand && !isExpanded) {
      // Stretch upward smoothly from 50dvh toward 86dvh as finger drags up
      const extraPx = Math.min(Math.round(-drag.deltaY), 380);
      sheetDragStyle = {
        maxHeight: `min(88dvh, calc(50dvh + ${extraPx}px))`,
        transition: 'none',
      };
    } else {
      // Subtle rubber-band resistance when pulling up past top limit
      const damped = Math.round(drag.deltaY * 0.16);
      sheetDragStyle = {
        transform: `translateY(${damped}px)`,
        transition: 'none',
      };
    }
  }

  return {
    isDragging: drag.active,
    sheetDragStyle,
    dragHandlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerCancel,
    },
    consumeJustDragged,
  };
}
