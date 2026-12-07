import { iconMarkup } from "./agentIcons.ts";
import type { WindowTabState } from "./windowTabs.ts";
import { type PaneStatus, statusMark } from "./paneStatus.ts";
import { visibleIds } from "./splitView.ts";

export type TabStripHandlers = {
    onSelect: (id: string) => void;
    onClose: (id: string) => void;
    /** Moves the pane tab to slot, a place between the tabs as they are now (0 is first, tabs.length last). */
    onMove?: (id: string, slot: number) => void;
    /** A person renamed the pane tab; "" returns it to its terminal's title. */
    onRename?: (id: string, name: string) => void;
};

/**
 * The state with the pane tab moved to slot, counted between the tabs as
 * they are before the move. The active pane tab stays active. Returns state
 * itself when nothing moves.
 */
export function moveTab(state: WindowTabState, id: string, slot: number): WindowTabState {
    const from = state.tabs.findIndex((tab) => tab.id === id);
    if (from < 0) {
        return state;
    }
    const clamped = Math.max(0, Math.min(slot, state.tabs.length));
    const to = clamped > from ? clamped - 1 : clamped;
    if (to === from) {
        return state;
    }
    const tabs = state.tabs.slice();
    tabs.splice(to, 0, ...tabs.splice(from, 1));
    return { ...state, tabs };
}

/** The slot a drop at x lands in, given each tab's left edge and width in order. */
export function dropSlot(boxes: { left: number; width: number }[], x: number): number {
    const i = boxes.findIndex((box) => x < box.left + box.width / 2);
    return i < 0 ? boxes.length : i;
}

const paintedIcons = new WeakMap<HTMLElement, { app: string; source: string }>();
const listHandlers = new WeakMap<HTMLElement, TabStripHandlers>();
// The pane tab being dragged in each list, so a drag from elsewhere is ignored.
const dragging = new WeakMap<HTMLElement, string>();

function tabButtons(list: HTMLElement): HTMLElement[] {
    return (Array.from(list.children) as HTMLElement[]).filter((child) => child.dataset.tabId);
}

function clearDropMark(list: HTMLElement) {
    for (const tab of tabButtons(list)) {
        delete tab.dataset.drop;
    }
}

function slotAt(list: HTMLElement, x: number): number {
    return dropSlot(tabButtons(list).map((tab) => tab.getBoundingClientRect()), x);
}

/** Listens on the list once for drags of its pane tabs. */
function watchDrops(list: HTMLElement) {
    list.addEventListener("dragover", (e) => {
        if (!dragging.has(list)) {
            return;
        }
        e.preventDefault();
        if (e.dataTransfer) {
            e.dataTransfer.dropEffect = "move";
        }
        const tabs = tabButtons(list);
        const slot = slotAt(list, e.clientX);
        tabs.forEach((tab, i) => {
            const mark = i === slot ? "before" : (slot === tabs.length && i === tabs.length - 1 ? "after" : undefined);
            if (mark) {
                tab.dataset.drop = mark;
            } else {
                delete tab.dataset.drop;
            }
        });
    });
    list.addEventListener("dragleave", (e) => {
        if (!e.relatedTarget || !list.contains(e.relatedTarget as Node)) {
            clearDropMark(list);
        }
    });
    list.addEventListener("drop", (e) => {
        const id = dragging.get(list);
        if (id === undefined) {
            return;
        }
        e.preventDefault();
        dragging.delete(list);
        clearDropMark(list);
        listHandlers.get(list)?.onMove?.(id, slotAt(list, e.clientX));
    });
}

/**
 * Brings the tab list in line with state. Existing pane tab buttons are
 * updated in place rather than rebuilt: busy agents change their title many
 * times a second, and a button replaced between mousedown and mouseup never
 * gets its click.
 */
export function renderTabList(
    list: HTMLElement,
    state: WindowTabState,
    titles: Map<string, string>,
    handlers: TabStripHandlers,
    statuses: Map<string, PaneStatus> = new Map(),
    icons: ReadonlyMap<string, string> = new Map(),
) {
    if (!listHandlers.has(list)) {
        watchDrops(list);
    }
    listHandlers.set(list, handlers);
    const existing = new Map<string, HTMLElement>();
    for (const child of Array.from(list.children)) {
        const id = (child as HTMLElement).dataset.tabId;
        if (id) {
            existing.set(id, child as HTMLElement);
        }
    }

    const shown = new Set(visibleIds(state));
    let previous: Element | null = null;
    for (const entry of state.tabs) {
        const id = entry.id;
        const tab = existing.get(id) ?? createTabButton(list, id, handlers);
        existing.delete(id);

        const status = statuses.get(id);
        const mark = statusMark(status);
        // A pane tab out of sight that waits on the person draws attention.
        // In a split, the one beside the focused pane tab is in sight too.
        const className = "at-tabs__tab"
            + (id === state.activeId ? " at-tabs__tab--active" : "")
            + (id !== state.activeId && shown.has(id) ? " at-tabs__tab--shown" : "")
            + (status?.state === "blocked" && !shown.has(id) ? " at-tabs__tab--attention" : "");
        if (tab.className !== className) {
            tab.className = className;
        }
        tab.setAttribute("aria-pressed", String(id === state.activeId));
        const icon = tab.querySelector<HTMLElement>(".at-tabs__icon")!;
        const app = entry.app || "";
        const source = icons.get(app) || "";
        const painted = paintedIcons.get(icon);
        if (!painted || painted.app !== app || painted.source !== source) {
            icon.innerHTML = iconMarkup(source, !app);
            paintedIcons.set(icon, { app, source });
        }
        const dot = tab.querySelector(".at-tabs__status") as HTMLElement | null;
        if (dot) {
            const dotClass = mark?.className ?? "at-tabs__status";
            if (dot.className !== dotClass) {
                dot.className = dotClass;
            }
            dot.hidden = !mark;
            const dotText = mark?.text ?? "";
            if (dot.title !== dotText) {
                dot.title = dotText;
                if (dotText) {
                    dot.setAttribute("aria-label", dotText);
                } else {
                    dot.removeAttribute("aria-label");
                }
            }
        }
        // A name the person set wins over the terminal's title.
        const label = entry.name || titles.get(id);
        const named = label || id;
        const title = mark ? `${named}: ${mark.text}` : named;
        if (tab.title !== title) {
            tab.title = title;
        }
        const labelEl = tab.querySelector(".at-tabs__label");
        const text = shortTabLabel(id, label);
        if (labelEl && labelEl.textContent !== text) {
            labelEl.textContent = text;
        }
        tab.dataset.name = entry.name ?? "";

        const expected: Element | null = previous ? previous.nextElementSibling : list.firstElementChild;
        if (expected !== tab) {
            list.insertBefore(tab, expected);
        }
        previous = tab;
    }

    for (const stale of existing.values()) {
        stale.remove();
    }
    // Anything else left after the last pane tab is not ours.
    let rest = previous ? previous.nextElementSibling : list.firstElementChild;
    while (rest) {
        const next = rest.nextElementSibling;
        rest.remove();
        rest = next;
    }
    fitTabs(list, state.activeId);
}

const overviewButtons = new WeakMap<HTMLElement, HTMLButtonElement>();
const shownActive = new WeakMap<HTMLElement, string>();

/**
 * Keeps every pane tab reachable when they do not fit: the strip scrolls
 * sideways (a vertical wheel scrolls it too), a newly active pane tab is
 * scrolled into sight, and a button after the strip lists them all.
 */
function fitTabs(list: HTMLElement, activeId: string) {
    let button = overviewButtons.get(list);
    if (!button) {
        button = createOverviewButton(list);
        overviewButtons.set(list, button);
        list.addEventListener("wheel", (e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                list.scrollLeft += e.deltaY;
                e.preventDefault();
            }
        }, { passive: false });
        const view = list.ownerDocument.defaultView as (Window & typeof globalThis) | null;
        if (view && typeof view.ResizeObserver === "function") {
            new view.ResizeObserver(() => showOverviewWhenCrowded(list)).observe(list);
        }
    }
    if (!button.isConnected && list.parentElement) {
        list.after(button);
    }
    if (shownActive.get(list) !== activeId) {
        shownActive.set(list, activeId);
        tabButtons(list).find((tab) => tab.dataset.tabId === activeId)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    showOverviewWhenCrowded(list);
}

function showOverviewWhenCrowded(list: HTMLElement) {
    const button = overviewButtons.get(list);
    if (!button) {
        return;
    }
    const crowded = list.scrollWidth > list.clientWidth + 1;
    button.hidden = !crowded;
    list.parentElement?.classList.toggle("at-tabs--crowded", crowded);
}

function createOverviewButton(list: HTMLElement): HTMLButtonElement {
    const button = list.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "at-tabs__overview-button";
    button.textContent = "⌄";
    button.title = "All pane tabs";
    button.setAttribute("aria-label", "All pane tabs");
    button.setAttribute("aria-haspopup", "menu");
    button.hidden = true;
    button.addEventListener("click", () => {
        openTabOverview(list);
    });
    return button;
}

/**
 * Opens a menu of every pane tab in the strip, in order, with its status
 * and full name; choosing one selects it. Returns the menu.
 */
export function openTabOverview(list: HTMLElement): HTMLElement {
    const doc = list.ownerDocument;
    doc.querySelector(".at-tabs__overview")?.remove();
    const menu = doc.createElement("div");
    menu.className = "at-tabs__overview";
    menu.setAttribute("role", "menu");

    const close = () => {
        menu.remove();
        doc.removeEventListener("pointerdown", onOutside, true);
        doc.removeEventListener("keydown", onKey, true);
    };
    const onOutside = (e: Event) => {
        if (!menu.contains(e.target as Node)) {
            close();
        }
    };
    const onKey = (e: Event) => {
        if ((e as KeyboardEvent).key === "Escape") {
            close();
        }
    };

    for (const tab of tabButtons(list)) {
        const id = tab.dataset.tabId ?? "";
        const item = doc.createElement("button");
        item.type = "button";
        item.className = "at-tabs__overview-item"
            + (tab.classList.contains("at-tabs__tab--active") ? " at-tabs__overview-item--active" : "");
        item.setAttribute("role", "menuitem");
        item.dataset.tabId = id;
        const dot = tab.querySelector(".at-tabs__status");
        if (dot && !(dot as HTMLElement).hidden) {
            item.appendChild(dot.cloneNode(true));
        }
        const icon = tab.querySelector(".at-tabs__icon");
        if (icon) item.appendChild(icon.cloneNode(true));
        const label = doc.createElement("span");
        label.className = "at-tabs__overview-label";
        label.textContent = tab.title || tab.querySelector(".at-tabs__label")?.textContent || id;
        item.appendChild(label);
        item.addEventListener("click", () => {
            close();
            listHandlers.get(list)?.onSelect(id);
            tab.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        });
        menu.appendChild(item);
    }

    const anchor = overviewButtons.get(list) ?? list;
    const r = anchor.getBoundingClientRect?.();
    if (r) {
        menu.style.top = `${r.bottom + 4}px`;
        menu.style.right = `${Math.max(8, (doc.documentElement.clientWidth || 0) - r.right)}px`;
    }
    doc.body.appendChild(menu);
    doc.addEventListener("pointerdown", onOutside, true);
    doc.addEventListener("keydown", onKey, true);
    (menu.querySelector(".at-tabs__overview-item--active") as HTMLElement | null)?.focus?.();
    return menu;
}

function createTabButton(list: HTMLElement, id: string, handlers: TabStripHandlers): HTMLElement {
    const doc = list.ownerDocument;
    const tab = doc.createElement("button");
    tab.type = "button";
    tab.dataset.tabId = id;
    tab.draggable = true;
    tab.setAttribute("aria-keyshortcuts", "Control+Shift+ArrowLeft Control+Shift+ArrowRight");

    const status = doc.createElement("span");
    status.className = "at-tabs__status";
    status.setAttribute("role", "img");
    status.hidden = true;
    tab.appendChild(status);
    const icon = doc.createElement("span");
    icon.className = "at-tabs__icon at-launcher__icon";
    icon.setAttribute("aria-hidden", "true");
    tab.appendChild(icon);

    const label = doc.createElement("span");
    label.className = "at-tabs__label";
    tab.appendChild(label);

    const close = doc.createElement("span");
    close.className = "at-tabs__close";
    close.textContent = "×";
    close.title = "Close terminal";
    close.addEventListener("click", (e) => {
        e.stopPropagation();
        handlers.onClose(id);
    });
    tab.appendChild(close);

    tab.addEventListener("click", () => listHandlers.get(list)?.onSelect(id));

    tab.addEventListener("dragstart", (e) => {
        dragging.set(list, id);
        if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", id);
        }
    });
    tab.addEventListener("dragend", () => {
        dragging.delete(list);
        clearDropMark(list);
    });

    // Ctrl+Shift+Left and Right move the focused pane tab one place.
    tab.addEventListener("keydown", (e) => {
        if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) {
            return;
        }
        e.preventDefault();
        const from = tabButtons(list).indexOf(tab);
        listHandlers.get(list)?.onMove?.(id, e.key === "ArrowLeft" ? from - 1 : from + 2);
        // Moving the button in the list takes focus from it.
        tab.focus();
    });

    // Double-click or F2 edits the name in place.
    const rename = () => {
        if (!listHandlers.get(list)?.onRename || tab.ownerDocument.querySelector(".at-tabs__rename")) {
            return;
        }
        const current = tab.dataset.name || tab.querySelector(".at-tabs__label")?.textContent || "";
        editTabName(tab, current, (name) => listHandlers.get(list)?.onRename?.(id, name));
    };
    tab.addEventListener("dblclick", (e) => {
        if (close.contains(e.target as Node)) {
            return;
        }
        e.preventDefault();
        rename();
    });
    tab.addEventListener("keydown", (e) => {
        if ((e as KeyboardEvent).key === "F2") {
            e.preventDefault();
            rename();
        }
    });
    return tab;
}

/** The longest pane tab name a person can set, in characters. */
export const MAX_TAB_NAME = 100;

/**
 * A pane tab name as a person typed it, on one line and at most
 * MAX_TAB_NAME characters. "" means the pane tab follows its terminal's title.
 */
export function cleanTabName(name: string): string {
    const line = name.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim();
    return Array.from(line).slice(0, MAX_TAB_NAME).join("").trim();
}

/**
 * Gives a pane tab the name a person typed. An empty name returns it to its
 * terminal's title.
 */
export function setTabName<T extends { id: string; name?: string }, S extends { tabs: T[]; activeId: string }>(
    state: S,
    id: string,
    name: string,
): S {
    const clean = cleanTabName(name);
    return {
        ...state,
        tabs: state.tabs.map((tab) => {
            if (tab.id !== id) {
                return tab;
            }
            const { name: _old, ...rest } = tab;
            return (clean ? { ...rest, name: clean } : rest) as T;
        }),
    };
}

/**
 * Edits a pane tab's name in a field over its button, which is left alone so
 * the strip can keep updating it. Enter, or leaving the field, saves; Escape
 * cancels. save is called only when the text changed.
 */
export function editTabName(tab: HTMLElement, current: string, save: (name: string) => void): HTMLInputElement {
    const doc = tab.ownerDocument;
    const input = doc.createElement("input");
    input.type = "text";
    input.className = "at-tabs__rename";
    input.value = current;
    input.maxLength = MAX_TAB_NAME;
    input.spellcheck = false;
    input.setAttribute("aria-label", "Pane tab name (empty for the terminal's title)");

    let open = true;
    const finish = (keep: boolean, refocus: boolean) => {
        if (!open) {
            return;
        }
        open = false;
        input.remove();
        if (keep && input.value !== current) {
            save(input.value);
        }
        if (refocus) {
            tab.focus?.();
        }
    };
    input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        // Enter and Escape during IME composition belong to the composition.
        if (e.isComposing || e.keyCode === 229) {
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            finish(true, true);
        } else if (e.key === "Escape") {
            e.preventDefault();
            finish(false, true);
        }
    });
    input.addEventListener("blur", () => finish(true, false));

    const r = tab.getBoundingClientRect?.();
    if (r) {
        input.style.top = `${r.top}px`;
        input.style.left = `${r.left}px`;
        input.style.width = `${Math.max(r.width, 120)}px`;
        input.style.height = `${r.height}px`;
    }
    doc.body.appendChild(input);
    input.focus?.();
    input.select?.();
    return input;
}

export function shortTabLabel(id: string, title?: string): string {
    const t = title?.trim();
    if (t) {
        return t.length > 16 ? `${t.slice(0, 15)}…` : t;
    }
    return id.slice(0, 8);
}
