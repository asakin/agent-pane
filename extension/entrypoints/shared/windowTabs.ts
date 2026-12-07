import { errorFromResponse, NativeUnavailable } from "./nativeRpc";
import type {
    RequestAttachTTY,
    RequestCreateTTY,
    RequestDestroyTTY,
    RequestLayoutTTY,
    ResponseAttachTTY,
    ResponseCreateTTY,
    ResponseLayoutTTY,
} from "./rpc";
import { layoutParams, newRunId as makeRunId } from "./runningTabs";
import { type Split, checkedSplit, otherInSplit, replaceSplitId, splitSlot } from "./splitView";
import { type TabLock, closeMissingLocks, isTabLock } from "./tabLock";

export type WindowTab = TabLock & {
    /** The PTY session attached to this pane tab now. */
    id: string;
    app: string;
    cwd?: string;
    /**
     * The host's id for the pane tab itself, which outlives its PTY
     * sessions. Page-read grants belong to it.
     */
    pane?: string;
    /**
     * The name a person gave the pane tab. While set, the terminal's title
     * no longer changes its label.
     */
    name?: string;
};

export type WindowTabState = {
    tabs: WindowTab[];
    /** The focused pane tab. */
    activeId: string;
    /** Two pane tabs shown one above the other; absent for a single view. */
    split?: Split;
};

function isWindowTab(value: unknown): value is WindowTab {
    if (!value || typeof value !== "object") {
        return false;
    }
    const tab = value as WindowTab;
    return typeof tab.id === "string" && tab.id !== "" && typeof tab.app === "string" && isTabLock(tab)
        && (tab.pane === undefined || typeof tab.pane === "string")
        && (tab.name === undefined || typeof tab.name === "string");
}

export function windowStateKey(windowId: number): string {
    return `agent-pane.window.${windowId}`;
}

/**
 * storage.local key of this browser run's id. The background makes a new one
 * each time Chrome starts, so a window id Chrome hands out again after a
 * restart does not name the window a pane tab was last shown in. It survives
 * an extension reload, which keeps Chrome's windows.
 */
export const RUN_ID_KEY = "agent-pane.runId";

export { newRunId, windowName } from "./runningTabs";

/** This browser run's id, made if the background has not made one yet. */
export async function currentRunId(): Promise<string> {
    const stored = await browser.storage.local.get<{ [RUN_ID_KEY]?: string }>(RUN_ID_KEY);
    const id = stored[RUN_ID_KEY];
    if (typeof id === "string" && /^[0-9a-f]{12}$/.test(id)) {
        return id;
    }
    const made = makeRunId();
    await browser.storage.local.set({ [RUN_ID_KEY]: made });
    return made;
}

export function legacySessionKey(windowId: number): string {
    return `agent-pane.ttySession.${windowId}`;
}

export async function resolveWindowId(): Promise<number> {
    const win = await browser.windows.getCurrent();
    if (win.id == null) {
        throw new Error("Could not resolve Chrome window id");
    }
    return win.id;
}

export async function loadWindowState(windowId: number): Promise<WindowTabState | null> {
    const key = windowStateKey(windowId);
    const stored = await browser.storage.session.get<{ [key: string]: WindowTabState }>(key);
    const state = stored[key];
    if (!state || !Array.isArray(state.tabs) || typeof state.activeId !== "string") {
        return null;
    }
    if (!state.tabs.every(isWindowTab)) {
        return null;
    }
    if (!state.tabs.some((tab) => tab.id === state.activeId)) {
        return null;
    }
    // Locked Chrome tabs may have closed while the side panel was shut.
    const checked = await closeMissingLocks(checkedSplit(state), chromeTabExists);
    if (checked !== state) {
        // The closed marks are also held in memory and saved with the next
        // state change, so a failed write must not block restoring terminals.
        try {
            await saveWindowState(windowId, checked);
        } catch (err) {
            console.warn("saving closed tab locks failed:", err);
        }
    }
    return checked;
}

/** Whether the Chrome tab exists. */
export async function chromeTabExists(tabId: number): Promise<boolean> {
    try {
        await browser.tabs.get(tabId);
        return true;
    } catch {
        return false;
    }
}

export async function saveWindowState(windowId: number, state: WindowTabState): Promise<void> {
    await browser.storage.session.set({ [windowStateKey(windowId)]: state });
}

/**
 * Tells the host what the window shows, for the layout document that
 * outlives Chrome. It rejects when the host did not take the report (an
 * older host, none, or one that could not write it), so the caller can send
 * what it carried again; the panel's own state is unchanged either way.
 */
export async function reportLayout(window: string, state: WindowTabState, space?: string): Promise<void> {
    const resp = await browser.runtime.sendMessage<RequestLayoutTTY, ResponseLayoutTTY>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "tty.layout",
        params: layoutParams(window, state.tabs, state.activeId, space, state.split),
    });
    if (resp && "error" in resp) {
        throw errorFromResponse(resp);
    }
}

export async function clearWindowState(windowId: number): Promise<void> {
    await browser.storage.session.remove(windowStateKey(windowId));
}

/**
 * Ends a PTY session. Passing its pane tab's id closes the pane tab too,
 * which revokes its page-read grants; leave it out when the pane tab lives
 * on with another session.
 */
export async function destroyTTY(id: string, pane?: string): Promise<void> {
    try {
        await browser.runtime.sendMessage<RequestDestroyTTY>({
            jsonrpc: "2.0",
            id: crypto.randomUUID(),
            method: "tty.destroy",
            params: pane ? { id, pane } : { id },
        });
    } catch {
        // Host may already be gone.
    }
}

export type TtyDimensions = {
    cols: number;
    rows: number;
};

export type CreateTTYOpts =
    | ({ mode: "shell"; cwd?: string } & TtyDimensions)
    | ({ mode: "app"; app: string; cwd?: string } & TtyDimensions);

/**
 * Starts a PTY session. With pane, the session replaces a dead one in that
 * pane tab and keeps its grants; without, the host makes a new pane tab.
 */
export async function createTTY(opts: CreateTTYOpts, pane?: string, window?: string): Promise<{ id: string; url: string; pane?: string }> {
    const cwd = opts.cwd || undefined;
    const params = opts.mode === "app"
        ? { mode: "app" as const, app: opts.app, cwd, pane, window, cols: opts.cols, rows: opts.rows }
        : { mode: "shell" as const, cwd, pane, window, cols: opts.cols, rows: opts.rows };
    const resp = await browser.runtime.sendMessage<RequestCreateTTY, ResponseCreateTTY>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "tty.create",
        params,
    });
    if ("error" in resp) {
        throw errorFromResponse(resp);
    }
    return resp.result;
}

export async function attachTTY(id: string, window?: string): Promise<{ id: string; url: string } | null> {
    const resp = await browser.runtime.sendMessage<RequestAttachTTY, ResponseAttachTTY>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "tty.attach",
        params: window ? { id, window } : { id },
    });
    if ("error" in resp) {
        const failure = errorFromResponse(resp);
        if (failure instanceof NativeUnavailable) {
            throw failure;
        }
        return null;
    }
    return resp.result;
}

/** Destroy orphan from pre-tabs single-session key, if any. */
export async function reclaimLegacySession(windowId: number): Promise<void> {
    const key = legacySessionKey(windowId);
    const stored = await browser.storage.session.get<{ [key: string]: string }>(key);
    const id = stored[key];
    if (!id) {
        return;
    }
    await browser.storage.session.remove(key);
    await destroyTTY(id);
}

export async function ensureWindowAlive(windowId: number, ttyId: string): Promise<void> {
    try {
        await browser.windows.get(windowId);
    } catch {
        await destroyTTY(ttyId);
        throw new Error("Chrome window closed before the terminal could attach");
    }
}

/**
 * Drop a dead id; pick a new activeId. A split showing it ends, and the
 * pane tab beside it keeps the focus. Returns null if tabs empty.
 */
export function pruneTab(state: WindowTabState, deadId: string): WindowTabState | null {
    const deadIndex = state.tabs.findIndex((tab) => tab.id === deadId);
    const tabs = state.tabs.filter((tab) => tab.id !== deadId);
    const fallback = tabs[0];
    if (!fallback) {
        return null;
    }
    const { split, ...rest } = state;
    if (split && splitSlot(split, deadId) !== null) {
        const other = otherInSplit(split, deadId);
        const replacement = tabs.slice(deadIndex).concat(tabs.slice(0, deadIndex)).find(tab => tab.id !== other);
        if (!replacement) return { ...rest, tabs, activeId: other };
        const side = split.top === deadId ? "top" : "bottom";
        return {
            ...state, tabs, split: { ...split, [side]: replacement.id },
            activeId: state.activeId === deadId ? replacement.id : state.activeId,
        };
    }
    let activeId = state.activeId;
    if (activeId === deadId) {
        const neighbor = state.tabs[deadIndex + 1] ?? state.tabs[deadIndex - 1];
        activeId = neighbor && neighbor.id !== deadId ? neighbor.id : fallback.id;
    }
    if (!tabs.some((tab) => tab.id === activeId)) {
        activeId = fallback.id;
    }
    return { ...state, tabs, activeId };
}

/** Points a pane tab at its replacement PTY session, and the host's pane id. */
export function replaceTabId(state: WindowTabState, oldId: string, nextId: string, pane?: string): WindowTabState {
    const split = replaceSplitId(state.split, oldId, nextId);
    return {
        ...state,
        tabs: state.tabs.map((tab) => tab.id === oldId ? { ...tab, id: nextId, ...(pane ? { pane } : {}) } : tab),
        activeId: state.activeId === oldId ? nextId : state.activeId,
        ...(split ? { split } : {}),
    };
}

export function tabApp(state: WindowTabState, id: string): string {
    return state.tabs.find((tab) => tab.id === id)?.app ?? "";
}

export function tabPane(state: WindowTabState, id: string): string | undefined {
    return state.tabs.find((tab) => tab.id === id)?.pane || undefined;
}

export function tabCwd(state: WindowTabState, id: string): string | undefined {
    const cwd = state.tabs.find((tab) => tab.id === id)?.cwd;
    return cwd || undefined;
}
