/**
 * The side panel's horizontal split: two pane tabs shown one above the
 * other. Pure helpers, so the panel and the tests share the same state
 * transitions. The focused pane tab is the state's activeId; typing, Send
 * tab, Teach agent and the Chrome tab lock act on it.
 */

/** Which pane tab each view of a split shows, and the top view's share of the height. */
export type Split = {
    top: string;
    bottom: string;
    /** The top view's fraction of the height both views share. */
    ratio: number;
};

type SplitState<T extends { id: string }> = {
    tabs: T[];
    activeId: string;
    split?: Split;
};

/** A view's slot: 0 is the top view (and the only one in a single view), 1 the bottom. */
export type Slot = 0 | 1;

export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;
export const DEFAULT_SPLIT_RATIO = 0.5;
/** How far one arrow key press moves the divider. */
export const SPLIT_RATIO_STEP = 0.05;

export function clampRatio(ratio: number): number {
    if (!Number.isFinite(ratio)) {
        return DEFAULT_SPLIT_RATIO;
    }
    return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

/**
 * The divider's new ratio for a key, or null when the key does not move it.
 * Up and Down step it; Page Up and Page Down step it further; Home and End
 * give the top view its least and most.
 */
export function ratioForKey(ratio: number, key: string): number | null {
    switch (key) {
        case "ArrowUp":
            return clampRatio(ratio - SPLIT_RATIO_STEP);
        case "ArrowDown":
            return clampRatio(ratio + SPLIT_RATIO_STEP);
        case "PageUp":
            return clampRatio(ratio - 4 * SPLIT_RATIO_STEP);
        case "PageDown":
            return clampRatio(ratio + 4 * SPLIT_RATIO_STEP);
        case "Home":
            return MIN_SPLIT_RATIO;
        case "End":
            return MAX_SPLIT_RATIO;
        default:
            return null;
    }
}

/**
 * The state's split if it still holds: two different pane tabs of the
 * state, one of them focused. A split saved by an older or newer panel that
 * does not hold is dropped, and the panel shows a single view.
 */
export function checkedSplit<T extends { id: string }, S extends SplitState<T>>(state: S): S {
    const split = state.split as unknown;
    if (split === undefined) {
        return state;
    }
    const { split: _dropped, ...single } = state;
    if (!split || typeof split !== "object") {
        return single as S;
    }
    const { top, bottom, ratio } = split as Partial<Split>;
    const has = (id: unknown) => typeof id === "string" && state.tabs.some((tab) => tab.id === id);
    if (!has(top) || !has(bottom) || top === bottom || (state.activeId !== top && state.activeId !== bottom)) {
        return single as S;
    }
    return { ...state, split: { top: top!, bottom: bottom!, ratio: clampRatio(typeof ratio === "number" ? ratio : DEFAULT_SPLIT_RATIO) } };
}

/** The pane tabs shown now: the focused one, and in a split the other one too. */
export function visibleIds(state: SplitState<{ id: string }>): string[] {
    return state.split ? [state.split.top, state.split.bottom] : [state.activeId];
}

/** The split's slot showing id, or null when id is not in the split. */
export function splitSlot(split: Split | undefined, id: string): Slot | null {
    if (!split) {
        return null;
    }
    if (split.top === id) {
        return 0;
    }
    return split.bottom === id ? 1 : null;
}

/**
 * Shows other beside the focused pane tab, which keeps its slot (focused in
 * slot; 0 in a single view). other takes the remaining slot and the focus.
 * Returns state itself when other cannot be shown beside it.
 */
export function splitWith<T extends { id: string }, S extends SplitState<T>>(state: S, other: string, focused: Slot = 0, ratio = DEFAULT_SPLIT_RATIO): S {
    if (state.split || other === state.activeId || !state.tabs.some((tab) => tab.id === other)) {
        return state;
    }
    const [top, bottom] = focused === 0 ? [state.activeId, other] : [other, state.activeId];
    return { ...state, activeId: other, split: { top, bottom, ratio: clampRatio(ratio) } };
}

/** Back to a single view of the focused pane tab. The other one keeps running. */
export function unsplit<S extends SplitState<{ id: string }>>(state: S): S {
    if (!state.split) {
        return state;
    }
    const { split: _dropped, ...single } = state;
    return single as S;
}

/**
 * Selecting a pane tab in the strip. One already shown gets the focus; in a
 * split, another one replaces the focused view's pane tab.
 */
export function selectTab<S extends SplitState<{ id: string }>>(state: S, id: string): S {
    if (!state.tabs.some((tab) => tab.id === id) || id === state.activeId) {
        return state;
    }
    const split = state.split;
    if (!split || splitSlot(split, id) !== null) {
        return { ...state, activeId: id };
    }
    const slot = splitSlot(split, state.activeId);
    return {
        ...state,
        activeId: id,
        split: slot === 0 ? { ...split, top: id } : { ...split, bottom: id },
    };
}

/** Select from a view's own tab bar. Picking the opposite view's tab swaps the two. */
export function selectInSlot<S extends SplitState<{ id: string }>>(state: S, slot: Slot, id: string): S {
    const split = state.split;
    if (!split || !state.tabs.some(tab => tab.id === id)) {
        return selectTab(state, id);
    }
    const here = slot === 0 ? "top" : "bottom";
    const there = slot === 0 ? "bottom" : "top";
    if (split[here] === id) {
        return focusSlot(state, slot);
    }
    return {
        ...state, activeId: id,
        split: { ...split, [here]: id, [there]: split[there] === id ? split[here] : split[there] },
    };
}

/** Moves the focus to the pane tab shown in slot. */
export function focusSlot<S extends SplitState<{ id: string }>>(state: S, slot: Slot): S {
    if (!state.split) {
        return state;
    }
    const id = slot === 0 ? state.split.top : state.split.bottom;
    return id === state.activeId ? state : { ...state, activeId: id };
}

/** The split with a pane tab's session id replaced by its replacement's. */
export function replaceSplitId(split: Split | undefined, oldId: string, nextId: string): Split | undefined {
    if (!split) {
        return undefined;
    }
    return {
        ...split,
        top: split.top === oldId ? nextId : split.top,
        bottom: split.bottom === oldId ? nextId : split.bottom,
    };
}

/** The split's other pane tab than id. */
export function otherInSplit(split: Split, id: string): string {
    return split.top === id ? split.bottom : split.top;
}

type TtySize = { tty: string; cols: number; rows: number };

function sameTtySize(a: TtySize, b: TtySize): boolean {
    return a.tty === b.tty && a.cols === b.cols && a.rows === b.rows;
}

/**
 * A tty.resize sender for one view: one request at a time, and while one is
 * out, sizes collapse into the newest. Each view has its own, so one view's
 * size never replaces the other's before it is sent.
 */
export function createResizeSender(send: (target: TtySize) => Promise<unknown>) {
    let latest: TtySize | null = null;
    let inflight = false;

    const kick = () => {
        if (inflight || !latest) {
            return;
        }
        inflight = true;
        const target = latest;
        void send(target).catch(() => undefined).finally(() => {
            inflight = false;
            if (latest && !sameTtySize(latest, target)) {
                kick();
            }
        });
    };

    return (target: TtySize) => {
        latest = target;
        kick();
    };
}
