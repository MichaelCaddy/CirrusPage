import { useCallback, useRef, useState } from "react";

const MAX_HISTORY = 100;
const GROUP_MS = 800;

interface State<T> {
  past: T[];
  present: T;
  future: T[];
}

/**
 * State with undo/redo. Consecutive edits sharing a `groupKey` within a short window count as
 * one step, so undo removes a burst of typing rather than a single letter.
 */
export function useUndoable<T>(initial: T) {
  const [state, setState] = useState<State<T>>({ past: [], present: initial, future: [] });
  const last = useRef<{ key?: string; at: number }>({ at: 0 });

  const set = useCallback((next: T, groupKey?: string) => {
    const at = Date.now();
    const grouped = groupKey !== undefined && last.current.key === groupKey && at - last.current.at < GROUP_MS;
    last.current = { key: groupKey, at };
    setState((s) =>
      grouped
        ? { ...s, present: next, future: [] }
        : { past: [...s.past, s.present].slice(-MAX_HISTORY), present: next, future: [] }
    );
  }, []);

  const undo = useCallback(() => {
    last.current = { at: 0 };
    setState((s) =>
      s.past.length
        ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] }
        : s
    );
  }, []);

  const redo = useCallback(() => {
    last.current = { at: 0 };
    setState((s) =>
      s.future.length
        ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) }
        : s
    );
  }, []);

  const reset = useCallback((value: T) => {
    last.current = { at: 0 };
    setState({ past: [], present: value, future: [] });
  }, []);

  return {
    value: state.present,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    set,
    undo,
    redo,
    reset,
  };
}
