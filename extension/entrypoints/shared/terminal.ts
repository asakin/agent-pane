import { applyInterfaceTheme } from "./interfaceTheme";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { bindKeySequences } from "./terminalKeys";
import type {
    RequestConfigGet,
    RequestConfigSet,
    RequestCreateTTY,
    RequestGetXtermConfig,
    RequestInitialize,
    ListedTTY,
    RequestListTTY,
    RequestResizeTTY,
    ResponseConfigGet,
    ResponseConfigSet,
    ResponseCreateTTY,
    ResponseGetXtermConfig,
    ResponseInitialize,
    ResponseListTTY,
} from "./rpc";
import { renderSetupScreen, renderUpdateScreen } from "./setup";
import { checkHost } from "./hostVersion";
import {
    type LauncherController,
    mountAgentLauncher,
    optsFromAppId,
} from "./agentLauncher";
import { NativeUnavailable } from "./nativeRpc";
import { moveTab, renderTabList, setTabName } from "./tabStrip";
import { type PtyAttachHandle, attachPtySocket } from "./ptyAttach";
import { RECONNECT_GAVE_UP, createReconnectBackoff } from "./reconnect";
import { mountQuickSettings } from "./quickSettings";
import { canStepFontSize, clampFontSize, configWithFontSize, stepFontSize } from "./fontSize";
import {
    type ChromeTabLike,
    concernsAgentTab,
    type TabLifecycleEvent,
    applyTabLifecycle,
    statusView,
    toggleLock,
    trackedTabId,
} from "./tabLock";
import type { PageFormat } from "./pageContent";
import { assertTabNotBlocked, isApproveMessage, isCancelMessage, isReadNotice, pasteBytes, readTabDocument, sendTabContent } from "./pageAccess";
import { blockedDomainsFromConfig } from "./blockedDomains";
import { createApprovalPrompts, createReadNotice, mountSendTab, mountTeach, sendTeachPrompt } from "./pagePanel";
import { isOwnExtensionPage } from "./sender";
import { describeUrl } from "./tabLock";
import { type PaneStatus, isStatusMessage, parseStatus } from "./paneStatus";
import {
    DEFAULT_SPLIT_RATIO,
    MAX_SPLIT_RATIO,
    MIN_SPLIT_RATIO,
    type Slot,
    clampRatio,
    createResizeSender,
    focusSlot,
    otherInSplit,
    ratioForKey,
    selectTab,
    splitSlot,
    splitWith,
    unsplit,
    visibleIds,
} from "./splitView";
import { listedTabs, mountRunningTabs, type OfferedSpace, openSpace, restoreAtStart, serialReporter, splitRunning } from "./runningTabs";

const terminalFontFamily = "JetBrainsMono Nerd Font Mono";

async function loadTerminalFont(config: Record<string, unknown>) {
    const family = typeof config.fontFamily === "string" ? config.fontFamily : "";
    if (!family.includes(terminalFontFamily)) {
        return;
    }
    const size = typeof config.fontSize === "number" ? config.fontSize : 13;
    const face = `${size}px "${terminalFontFamily}"`;
    await Promise.all([
        document.fonts.load(face),
        document.fonts.load(`bold ${face}`),
        document.fonts.load(`italic ${face}`),
        document.fonts.load(`bold italic ${face}`),
    ]);
}
import {
    type WindowTab,
    type WindowTabState,
    attachTTY,
    chromeTabExists,
    clearWindowState,
    createTTY,
    currentRunId,
    destroyTTY,
    ensureWindowAlive,
    loadWindowState,
    pruneTab,
    reclaimLegacySession,
    replaceTabId,
    tabPane,
    resolveWindowId,
    reportLayout,
    saveWindowState,
    tabApp,
    tabCwd,
    type TtyDimensions,
    windowName,
} from "./windowTabs";

/**
 * Switches the terminal to the WebGL renderer. The addon is a quarter of the
 * side panel's code, so it loads in its own chunk after the terminal opens;
 * until then, and wherever WebGL fails, the DOM renderer draws.
 */
async function useWebglRenderer(terminal: Terminal): Promise<void> {
    try {
        const { WebglAddon } = await import("@xterm/addon-webgl");
        const webglAddon = new WebglAddon();
        webglAddon.onContextLoss(() => {
            webglAddon.dispose();
        });
        terminal.loadAddon(webglAddon);
    } catch {
        // The DOM renderer stays.
    }
}

/** tty.list's sessions, or null when the host did not answer. */
async function listTTY(): Promise<ListedTTY[] | null> {
    const resp = await browser.runtime.sendMessage<RequestListTTY, ResponseListTTY>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "tty.list",
        params: undefined,
    }).catch(() => undefined);
    if (!resp || "error" in resp || !Array.isArray(resp.result?.sessions)) {
        return null;
    }
    return resp.result.sessions;
}

/** The host's names of the Chrome windows open now, other than windowId. */
async function otherWindowNames(windowId: number, runId: string): Promise<Set<string>> {
    const names = new Set<string>();
    try {
        for (const win of await browser.windows.getAll()) {
            if (win.id != null && win.id !== windowId) {
                names.add(windowName(win.id, runId));
            }
        }
    } catch {
        // Without the list, nothing is assumed held by another window.
    }
    return names;
}

const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");

/** Color the terminal with the theme config.json sets for this color scheme. */
async function applyTheme(terminal: Terminal, variant: "light" | "dark") {
    const resp = await browser.runtime.sendMessage<RequestGetXtermConfig, ResponseGetXtermConfig>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "xterm.getConfig",
        params: { variant },
    });
    if ("error" in resp) {
        return;
    }
    terminal.options.theme = resp.result.theme;
    applyInterfaceTheme(terminal.options.theme?.background, terminal.options.theme?.foreground);
}

function useBlockCursor(terminal: Terminal) {
    terminal.options.cursorStyle = "block";
    // Shells ask for a thin bar. Keep the full rectangle.
    terminal.parser.registerCsiHandler({ intermediates: " ", final: "q" }, () => {
        terminal.options.cursorStyle = "block";
        return true;
    });
}

function isSidePanelPage(): boolean {
    const path = location.pathname;
    return path.endsWith("sidepanel.html") || path.includes("/sidepanel");
}

function isEphemeralLaunch(): boolean {
    return new URLSearchParams(location.search).has("app") || !isSidePanelPage();
}

async function createEphemeralTTY(size: TtyDimensions): Promise<{ id: string; url: string }> {
    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.has("app")) {
        const resp = await browser.runtime.sendMessage<RequestCreateTTY, ResponseCreateTTY>({
            jsonrpc: "2.0",
            id: crypto.randomUUID(),
            method: "tty.create",
            params: {
                mode: "app",
                app: searchParams.get("app")!,
                args: searchParams.getAll("arg"),
                cwd: searchParams.get("cwd") || undefined,
                cols: size.cols,
                rows: size.rows,
            },
        });
        if ("error" in resp) {
            throw new Error(resp.error.message);
        }
        return resp.result;
    }
    return createTTY({ mode: "shell", cols: size.cols, rows: size.rows });
}

type TtySize = TtyDimensions & { tty: string };

function sendResize(target: TtySize): Promise<unknown> {
    return browser.runtime.sendMessage<RequestResizeTTY>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "tty.resize",
        params: { tty: target.tty, cols: target.cols, rows: target.rows },
    });
}

function watchTerminalBox(
    anchor: HTMLElement,
    terminal: Terminal,
    fit: FitAddon,
    onBox: () => void,
) {
    const apply = () => {
        fit.fit();
        if (terminal.rows > 0) {
            terminal.refresh(0, terminal.rows - 1);
        }
        onBox();
    };
    apply();
    new ResizeObserver(apply).observe(anchor);
}

/** The Blocked domains list as config.json has it now. */
async function currentBlockedDomains(): Promise<string[]> {
    return blockedDomainsFromConfig(await browser.runtime.sendMessage<RequestConfigGet, ResponseConfigGet>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "config.get",
        params: undefined,
    }));
}

async function saveFontSize(size: number) {
    const current = await browser.runtime.sendMessage<RequestConfigGet, ResponseConfigGet>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "config.get",
        params: undefined,
    });
    if ("error" in current) {
        throw new Error(current.error.message);
    }
    const resp = await browser.runtime.sendMessage<RequestConfigSet, ResponseConfigSet>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "config.set",
        params: { config: configWithFontSize(current.result.config, size) },
    });
    if ("error" in resp) {
        throw new Error(resp.error.message);
    }
}

/** Top-right −/+ buttons that change every terminal view's font size live. */
function mountFontSizeControls(
    host: HTMLElement,
    views: () => { terminal: Terminal; fit: FitAddon }[],
    refocus: () => void,
    xtermConfig: Record<string, unknown>,
) {
    host.className = "at-fontsize";

    const makeButton = (label: string, title: string, delta: number) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "at-fontsize__button";
        button.textContent = label;
        button.title = title;
        button.setAttribute("aria-label", title);
        // Keep focus in the terminal instead of the button.
        button.addEventListener("mousedown", (e) => e.preventDefault());
        button.addEventListener("click", () => void change(delta));
        host.appendChild(button);
        return button;
    };

    const smaller = makeButton("−", "Decrease font size", -1);
    const larger = makeButton("+", "Increase font size", 1);

    let size = clampFontSize(views()[0]?.terminal.options.fontSize);
    let saveChain: Promise<void> = Promise.resolve();

    const sync = () => {
        smaller.disabled = !canStepFontSize(size, -1);
        larger.disabled = !canStepFontSize(size, 1);
    };

    async function change(delta: number) {
        const next = stepFontSize(size, delta);
        if (next === size) {
            refocus();
            return;
        }
        size = next;
        sync();
        await loadTerminalFont({ ...xtermConfig, fontSize: next });
        if (size !== next) {
            return;
        }
        for (const { terminal, fit } of views()) {
            terminal.options.fontSize = next;
            // fit() resizes cols/rows; onResize then sends tty.resize.
            fit.fit();
            if (terminal.rows > 0) {
                terminal.refresh(0, terminal.rows - 1);
            }
        }
        refocus();
        saveChain = saveChain
            .then(() => saveFontSize(next))
            .catch((err) => console.error("font size save failed:", err));
    }

    sync();
}

function showSetup(message: string) {
    document.body.className = "at-setup-host";
    document.body.innerHTML = "";
    document.body.appendChild(renderSetupScreen(message));
}

function showUpdate(found: string, needed: string) {
    document.body.className = "at-setup-host";
    document.body.innerHTML = "";
    document.body.appendChild(renderUpdateScreen(found, needed, async () => {
        await initializeHost(true);
    }));
}

function initializeHost(reconnect = false) {
    return browser.runtime.sendMessage<RequestInitialize, ResponseInitialize>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "initialize",
        params: { reconnect },
    });
}

function renderStatusBar(bar: HTMLElement, tab: WindowTab | undefined, chromeTab: ChromeTabLike | undefined) {
    const view = statusView(tab, chromeTab);
    bar.className = `at-status at-status--${view.mode}`;
    bar.title = view.tooltip;
    const icon = document.createElement("span");
    icon.className = "at-status__icon";
    icon.textContent = view.mode === "following" ? "\u{1F513}" : view.mode === "locked" ? "\u{1F512}" : "\u26A0";
    const text = document.createElement("span");
    text.className = "at-status__text";
    text.textContent = view.text;
    bar.replaceChildren(icon, text);
    bar.setAttribute("aria-label", view.tooltip);
}

async function main() {
    const anchor = document.getElementById("terminal");
    if (!anchor) {
        console.error("terminal element not found");
        return;
    }

    // No terminal is created or attached until the host is new enough.
    const hostResp = await initializeHost();
    if ("error" in hostResp) {
        showSetup(hostResp.error.message);
        return;
    }
    const host = checkHost(hostResp.result);
    if (!host.ok) {
        showUpdate(host.version, host.neededVersion);
        return;
    }

    const xtermResp = await browser.runtime.sendMessage<RequestGetXtermConfig, ResponseGetXtermConfig>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "xterm.getConfig",
        params: {
            variant: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
        },
    });

    if ("error" in xtermResp) {
        showSetup(xtermResp.error.message);
        return;
    }

    // Ephemeral: terminal.html / popup / ?app= — no strip, no window state.
    if (isEphemeralLaunch()) {
        await loadTerminalFont(xtermResp.result);
        await runSingleTerminal(anchor, xtermResp.result);
        return;
    }

    const xtermConfig = xtermResp.result;
    const strip = document.getElementById("tab-strip");
    const statusBar = document.getElementById("status-bar");
    const sendTabHost = document.getElementById("send-tab");
    const teachHost = document.getElementById("teach-agent");
    const approveHost = document.getElementById("page-approve");
    const noticeHost = document.getElementById("page-notice");
    if (!strip || !statusBar || !sendTabHost || !teachHost || !approveHost || !noticeHost) {
        showSetup("Tab strip missing from side panel");
        return;
    }

    let windowId: number;
    try {
        windowId = await resolveWindowId();
    } catch (err) {
        showSetup((err as Error).message);
        return;
    }

    await reclaimLegacySession(windowId);
    const runId = await currentRunId();
    const myWindow = windowName(windowId, runId);

    // Each change of order, active pane tab or lock also goes to the host,
    // which keeps it in the layout document that outlives Chrome. With
    // space, this window took that space from the Running pane tabs list.
    const report = serialReporter<WindowTabState>((r) => reportLayout(r.window, r.state, r.space));
    async function saveState(next: WindowTabState, space?: string) {
        await saveWindowState(windowId, next);
        report({ window: myWindow, state: next, ...(space ? { space } : {}) });
    }

    strip.hidden = false;
    strip.classList.add("at-tabs");
    strip.replaceChildren();

    const list = document.createElement("div");
    list.className = "at-tabs__list";
    strip.appendChild(list);

    const launcherHost = document.createElement("div");
    strip.appendChild(launcherHost);

    const runningHost = document.createElement("div");
    strip.appendChild(runningHost);

    let launcher!: LauncherController;
    launcher = mountAgentLauncher(launcherHost, {
        onLaunch: (appId, cwd, split) => void newTab(appId, cwd, split),
        canLaunch: () => !!state,
    });

    const fontSizeHost = document.createElement("div");
    strip.appendChild(fontSizeHost);

    const splitButton = document.createElement("button");
    strip.appendChild(splitButton);

    const settingsHost = document.createElement("div");
    strip.appendChild(settingsHost);

    // Listen before reading saved locks, so a locked Chrome tab that closes or
    // is replaced while the panel starts up is not missed. Events queue until
    // the status bar below takes over.
    let onTabLifecycle: ((event: TabLifecycleEvent) => void) | undefined;
    const earlyTabEvents: TabLifecycleEvent[] = [];
    const tabLifecycle = (event: TabLifecycleEvent) => {
        if (onTabLifecycle) {
            onTabLifecycle(event);
        } else {
            earlyTabEvents.push(event);
        }
    };
    browser.tabs.onRemoved.addListener((tabId) => tabLifecycle({ removed: tabId }));
    browser.tabs.onReplaced.addListener((addedTabId, removedTabId) => tabLifecycle({ removed: removedTabId, added: addedTabId }));

    let state = await loadWindowState(windowId);
    if (state && state.tabs.length === 0) {
        state = null;
    }
    // Durable pane tabs last shown in this window outlive the panel's own
    // record of them (an extension reload clears it): take them back.
    const listedAtStart = await listTTY();
    const restored = listedAtStart && await restoreAtStart(state, listedAtStart, myWindow, runId, chromeTabExists);
    if (restored) {
        state = restored;
        await saveState(state);
    }

    const backendLabel = document.getElementById("active-backend")!;
    const backendNames = new Map<string, string>();
    const titles = new Map<string, string>();
    // Pane tabs whose title in titles came from the host, not the terminal.
    const hostTitled = new Set<string>();
    // What each pane tab's program reports it is doing (Durable only).
    const statuses = new Map<string, PaneStatus>();
    // When each pane tab last had a live tty.event, counted by liveSeq, so a
    // tty.list answer does not replace facts newer than it.
    let liveSeq = 0;
    const liveAt = new Map<string, number>();
    // Bumped by each change of what the panel shows, so a pane tab still
    // being created for an older one is ended instead of shown.
    let changeGen = 0;

    await loadTerminalFont(xtermConfig);

    // The terminal views: slot 0 on top, and the only one in a single view
    // unless a split ended with the focus below; slot 1 below it in a split.
    // Each has its own xterm, socket, resize sender and reconnect backoff,
    // so both keep rendering and each one's input goes to its own session.
    type View = {
        slot: Slot;
        host: HTMLElement;
        terminal: Terminal;
        fit: FitAddon;
        /** The session the view is attached or attaching to. */
        want: string;
        /** The session the view's socket is attached to. */
        tty: string;
        /** Bumped by each attach and detach, so a stale one stands down. */
        gen: number;
        attaching: boolean;
        ws: WebSocket | null;
        attach: PtyAttachHandle | null;
        reconnect: ReturnType<typeof createReconnectBackoff>;
        resize: (target: TtySize) => void;
        /** The failure the view shows in place of its terminal, if any. */
        error: HTMLElement | null;
    };

    anchor.classList.add("at-views");
    const viewHosts = [document.createElement("div"), document.createElement("div")] as const;
    for (const host of viewHosts) {
        host.className = "at-view";
    }
    const divider = document.createElement("div");
    divider.className = "at-split__divider";
    divider.hidden = true;
    divider.tabIndex = 0;
    divider.setAttribute("role", "separator");
    divider.setAttribute("aria-orientation", "horizontal");
    divider.setAttribute("aria-label", "Resize the split (Up and Down arrows)");
    divider.setAttribute("aria-valuemin", String(Math.round(MIN_SPLIT_RATIO * 100)));
    divider.setAttribute("aria-valuemax", String(Math.round(MAX_SPLIT_RATIO * 100)));
    anchor.replaceChildren(viewHosts[0], divider, viewHosts[1]);

    const views: [View | undefined, View | undefined] = [undefined, undefined];
    // The slot a single view shows: the one the focused pane tab had when a
    // split ended, so it keeps its terminal and session.
    let singleSlot: Slot = 0;
    // The divider's place for the next split.
    let splitRatio = state?.split?.ratio ?? DEFAULT_SPLIT_RATIO;
    // What the split button shows now. The strip refreshes many times a
    // second, and a button repainted between mousedown and mouseup never
    // gets its click. Declared before anything paints the button.
    let paintedSplit: string | undefined;

    // The pane tab slot should show; "" for a hidden one.
    const desiredId = (slot: Slot): string => {
        if (!state) {
            return "";
        }
        if (state.split) {
            return slot === 0 ? state.split.top : state.split.bottom;
        }
        return slot === singleSlot ? state.activeId : "";
    };
    const focusedSlot = (): Slot => state?.split ? (splitSlot(state.split, state.activeId) ?? 0) : singleSlot;
    const focusedView = (): View | undefined => views[focusedSlot()];
    const liveViews = (): View[] => views.filter((view): view is View => !!view);

    function makeView(slot: Slot): View {
        const host = viewHosts[slot];
        // A view made later takes the font size and theme the first has now.
        const first = views[0];
        const terminal = new Terminal(first
            ? { ...xtermConfig, fontSize: first.terminal.options.fontSize, theme: first.terminal.options.theme }
            : xtermConfig);
        useBlockCursor(terminal);
        bindKeySequences(terminal);
        const fit = new FitAddon();
        terminal.loadAddon(fit);
        terminal.loadAddon(new WebLinksAddon());
        terminal.open(host);
        const view: View = {
            slot,
            host,
            terminal,
            fit,
            want: "",
            tty: "",
            gen: 0,
            attaching: false,
            ws: null,
            attach: null,
            reconnect: createReconnectBackoff(),
            resize: createResizeSender(sendResize),
            error: null,
        };
        terminal.onResize((size) => {
            if (!view.tty) {
                return;
            }
            view.resize({ tty: view.tty, cols: size.cols, rows: size.rows });
        });
        terminal.onTitleChange((title) => {
            if (!view.tty || !state) {
                return;
            }
            titles.set(view.tty, title);
            hostTitled.delete(view.tty);
            if (view.tty === state.activeId) {
                document.title = `${title}  |  Agent Pane`;
            }
            refreshStrip();
        });
        // Clicking or tabbing into a view of a split focuses its pane tab.
        host.addEventListener("focusin", () => void focusView(slot));
        void useWebglRenderer(terminal);
        views[slot] = view;
        return view;
    }

    const viewAt = (slot: Slot): View => views[slot] ?? makeView(slot);

    const topView = makeView(0);
    applyInterfaceTheme(topView.terminal.options.theme?.background, topView.terminal.options.theme?.foreground);

    mountFontSizeControls(fontSizeHost, liveViews, () => focusedView()?.terminal.focus(), xtermConfig);
    mountQuickSettings(settingsHost, {
        onThemeSaved: async () => {
            await Promise.all(liveViews().map((view) => applyTheme(view.terminal, darkScheme.matches ? "dark" : "light")));
        },
        onAlphabeticalSaved: () => launcher.refreshCatalog(),
    });

    // Chrome tab tracking for the bottom status bar.
    let activeChromeTabId: number | undefined;
    let shownChromeTabId: number | undefined;
    // Agent tab the bar currently shows. Lags state.activeId while a switch
    // or lookup is in flight.
    let shownAgentId: string | undefined;
    let statusGen = 0;
    let teach: ReturnType<typeof mountTeach> | undefined;

    const activeAgentTab = (): WindowTab | undefined =>
        state?.tabs.find((tab) => tab.id === state!.activeId);

    async function refreshStatus(known?: ChromeTabLike) {
        const gen = ++statusGen;
        const agentTab = activeAgentTab();
        const id = trackedTabId(agentTab, activeChromeTabId);
        let chromeTab: ChromeTabLike | undefined;
        if (id !== undefined) {
            if (known?.id === id) {
                chromeTab = known;
            } else {
                try {
                    chromeTab = await browser.tabs.get(id);
                } catch {
                    chromeTab = undefined;
                }
            }
        }
        if (gen !== statusGen) {
            return;
        }
        shownChromeTabId = chromeTab?.id;
        shownAgentId = agentTab?.id;
        renderStatusBar(statusBar!, agentTab, chromeTab);
        teach?.setEnabled(!!agentTab);
    }

    async function updateLocks(next: WindowTabState) {
        if (next === state) {
            return;
        }
        state = next;
        await saveState(state);
    }

    statusBar.hidden = false;
    statusBar.addEventListener("click", () => {
        if (!state) {
            return;
        }
        // The bar still shows another agent tab: acting on it would apply that
        // tab's lock to this one. Let the refresh catch up instead.
        if (shownAgentId !== state.activeId) {
            void refreshStatus();
            return;
        }
        void updateLocks(toggleLock(state, state.activeId, shownChromeTabId)).then(() => refreshStatus());
    });

    browser.tabs.onActivated.addListener((info) => {
        if (info.windowId !== windowId) {
            return;
        }
        activeChromeTabId = info.tabId;
        void refreshStatus();
    });

    browser.tabs.onUpdated.addListener((_tabId, _change, chromeTab) => {
        if (concernsAgentTab(activeAgentTab(), windowId, activeChromeTabId, chromeTab)) {
            void refreshStatus(chromeTab);
        }
    });

    onTabLifecycle = (event) => {
        if (activeChromeTabId === event.removed) {
            activeChromeTabId = event.added;
        }
        if (state) {
            void updateLocks(applyTabLifecycle(state, [event]));
        }
        void refreshStatus();
    };
    if (state && earlyTabEvents.length > 0) {
        void updateLocks(applyTabLifecycle(state, earlyTabEvents.splice(0)));
    }

    // Page reading. Send tab is the person's own action, so it needs no
    // prompt; reads an agent asks for are approved here, per terminal.
    const notice = createReadNotice(noticeHost);
    const terminalName = (tty: string) => state?.tabs.find((tab) => tab.id === tty)?.name || titles.get(tty)
        || tabApp(state ?? { tabs: [], activeId: "" }, tty) || "Terminal";
    const prompts = createApprovalPrompts(approveHost, terminalName);

    // Whether the focused view still shows tty, attached as it was at gen
    // and taking input. Send tab and Teach agent deliver only then.
    const isFocusedDestination = (view: View, tty: string, gen: number) =>
        !!state && state.activeId === tty && focusedView() === view && view.tty === tty
        && gen === view.gen && view.ws?.readyState === WebSocket.OPEN && !!view.attach;

    async function sendTab(format: PageFormat) {
        const agentTab = activeAgentTab();
        const view = focusedView();
        if (!state || !agentTab || !view || shownAgentId !== agentTab.id) {
            return;
        }
        const tabId = trackedTabId(agentTab, activeChromeTabId);
        if (tabId === undefined) {
            notice("No tab to send: the locked tab was closed", true);
            return;
        }
        const tty = agentTab.id;
        const gen = view.gen;
        // The same checks as an agent's read, with no approval to bypass.
        const pageApis = { tabs: browser.tabs, scripting: browser.scripting, blockedDomains: currentBlockedDomains };
        try {
            const sent = await sendTabContent({
                read: () => readTabDocument(pageApis, tabId, format, false),
                describe: async () => {
                    const tab = await browser.tabs.get(tabId).catch(() => undefined);
                    return tab?.title || describeUrl(tab?.url ?? "");
                },
                checkBlocked: (sourceUrl) => assertTabNotBlocked(pageApis, tabId, sourceUrl),
                // Still the pane tab it was clicked for, focused and
                // attached; the attachment itself says whether it is taking
                // input yet.
                isDestination: () => isFocusedDestination(view, tty, gen),
                deliver: (content) => {
                    const bytes = pasteBytes(content, view.terminal.modes.bracketedPasteMode);
                    if (!view.attach?.sendInput(bytes)) {
                        return false;
                    }
                    view.terminal.scrollToBottom();
                    return true;
                },
            });
            if (sent === null) {
                notice("Not sent: the pane tab changed or was still reconnecting while the Chrome tab was read", true);
                return;
            }
            view.terminal.focus();
            notice(`Sent ${sent}`);
        } catch (err) {
            notice((err as Error).message, true);
        }
    }

    mountSendTab(sendTabHost, (format) => void sendTab(format));
    sendTabHost.hidden = false;

    // Teach agent types a fixed prompt into the focused pane tab and
    // presses Enter, with the same destination checks as Send tab.
    async function teachAgent() {
        const tty = activeAgentTab()?.id;
        const view = focusedView();
        if (!tty || !view) {
            return;
        }
        const gen = view.gen;
        const sent = await sendTeachPrompt({
            isDestination: () => isFocusedDestination(view, tty, gen),
            deliver: (bytes) => !!view.attach?.sendInput(bytes),
            wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        });
        if (sent === "not-sent") {
            notice("Not sent: the pane tab changed or was still reconnecting", true);
            return;
        }
        if (sent === "typed") {
            notice(`Typed in ${terminalName(tty)} but Enter not pressed: the pane tab changed. Press Enter there, or clear its input before retrying`, true);
            return;
        }
        view.terminal.scrollToBottom();
        view.terminal.focus();
    }

    teach = mountTeach(teachHost, teachAgent);
    teach.setEnabled(!!activeAgentTab());
    teachHost.hidden = false;

    browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!isOwnExtensionPage(sender, browser.runtime.id, browser.runtime.getURL("/"))) {
            return false;
        }
        // Only the panel holding the terminal answers for it.
        if (isApproveMessage(msg) && hasTab(msg.tty)) {
            void prompts.ask(msg).then((choice) => sendResponse({ choice }));
            return true;
        }
        if (isCancelMessage(msg) && hasTab(msg.tty)) {
            prompts.cancel(msg.tty, msg.id);
            return false;
        }
        if (isReadNotice(msg) && hasTab(msg.tty)) {
            notice(`${terminalName(msg.tty)} read ${msg.title || describeUrl(msg.url)}`);
        }
        if (isStatusMessage(msg) && hasTab(msg.event.tty)) {
            liveAt.set(msg.event.tty, ++liveSeq);
            applyFacts(msg.event.tty, msg.event.status, msg.event.title);
        }
        return false;
    });

    // Records what a pane tab's program reports. A title the host knows
    // stands in until the attached terminal sets one itself; an empty one
    // clears a title the host gave.
    function applyFacts(tty: string, status: PaneStatus | null, title?: string) {
        if (status) {
            statuses.set(tty, status);
        } else {
            statuses.delete(tty);
        }
        if (title !== undefined && !liveViews().some((view) => view.tty === tty)) {
            if (title) {
                titles.set(tty, title);
                hostTitled.add(tty);
            } else if (hostTitled.delete(tty)) {
                titles.delete(tty);
            }
        }
        if (state) {
            refreshStrip();
        }
    }

    // What pane tabs reported before this panel opened, or, given one id,
    // before that new session joined it. A pane tab with a live event since
    // the query began keeps that newer one. A full load also updates the
    // Running pane tabs list.
    async function loadFacts(only?: string, listed?: ListedTTY[] | null) {
        const since = liveSeq;
        const sessions = listed ?? await listTTY();
        if (!sessions) {
            return;
        }
        for (const session of sessions) {
            if (typeof session?.id !== "string" || !hasTab(session.id) || (only !== undefined && session.id !== only)) {
                continue;
            }
            backendNames.set(session.id, session.durable === true ? "Durable" : "Built-in");
            if ((liveAt.get(session.id) ?? 0) <= since) {
                applyFacts(session.id, parseStatus(session.status), typeof session.title === "string" ? session.title : undefined);
            }
        }
        backendLabel.textContent = backendNames.get(state?.activeId ?? "") ?? "";
        if (only === undefined) {
            const held = new Set(state?.tabs.map((tab) => tab.id) ?? []);
            running.set(splitRunning(sessions, myWindow, held, await otherWindowNames(windowId, runId)).offer);
        }
    }

    // Running pane tabs: Durable sessions no open side panel shows.
    const running = mountRunningTabs(runningHost, {
        onRefresh: () => loadFacts(),
        onOpen: (s) => void openRunning(s),
        onOpenSpace: (space) => void openRunningSpace(space),
        onEnd: (s) => void endRunning(s),
    });

    // A window closing elsewhere can leave Durable pane tabs to offer here,
    // even while the list is hidden for having none.
    browser.windows.onRemoved.addListener((closed) => {
        if (closed !== windowId) {
            void loadFacts();
        }
    });

    async function openRunning(s: ListedTTY) {
        if (!state) {
            return;
        }
        const tabs = hasTab(s.id) ? [] : await listedTabs([s], runId, chromeTabExists);
        if (!state) {
            return;
        }
        if (!hasTab(s.id)) {
            state = { ...state, tabs: [...state.tabs, ...tabs] };
            await saveState(state);
            refreshStrip();
        }
        await switchTo(s.id);
        if (tabs.length === 0) {
            return;
        }
        void loadFacts();
    }

    // Takes a whole space shown in no window: its pane tabs open here in
    // their order, with the one it showed last active.
    async function openRunningSpace(space: OfferedSpace) {
        if (!state) {
            return;
        }
        const opened = await openSpace(space, runId, chromeTabExists);
        const fresh = opened.tabs.filter((tab) => !hasTab(tab.id));
        if (state && fresh.length > 0) {
            state = { ...state, tabs: [...state.tabs, ...fresh] };
            await saveState(state, space.id);
            refreshStrip();
        }
        await switchTo(opened.activeId);
        void loadFacts();
    }

    async function endRunning(s: ListedTTY) {
        if (hasTab(s.id)) {
            await closeTab(s.id);
        } else {
            await destroyTTY(s.id, typeof s.pane === "string" && s.pane ? s.pane : undefined);
        }
        void loadFacts();
    }

    try {
        const [activeChromeTab] = await browser.tabs.query({ active: true, windowId });
        activeChromeTabId = activeChromeTab?.id;
    } catch {
        activeChromeTabId = undefined;
    }
    void refreshStatus();

    const refreshStrip = () => {
        for (const id of backendNames.keys()) {
            if (!hasTab(id)) backendNames.delete(id);
        }
        backendLabel.textContent = backendNames.get(state!.activeId) ?? "";
        renderTabList(list, state!, titles, {
            onSelect: (id) => void switchTo(id),
            onClose: (id) => void closeTab(id),
            onMove: (id, slot) => void moveTo(id, slot),
            onRename: (id, name) => void renameTab(id, name),
        }, statuses);
        launcher.setLaunchEnabled(true);
        paintSplitButton();
        void refreshStatus();
    };

    // A name the person set replaces the terminal's title in the strip, and
    // goes to the host with the layout, so a Durable pane tab keeps it.
    async function renameTab(id: string, name: string) {
        if (!state || !hasTab(id)) {
            return;
        }
        state = setTabName(state, id, name);
        refreshStrip();
        await saveState(state);
    }

    function hasTab(id: string): boolean {
        return !!state && state.tabs.some((tab) => tab.id === id);
    }

    async function openKind(app: string, size: TtyDimensions, remember: boolean, cwd?: string): Promise<{ id: string; url: string; pane?: string; app: string; cwd?: string }> {
        try {
            const created = await createTTY(optsFromAppId(app, size, cwd), undefined, myWindow);
            if (remember) {
                await launcher.rememberApp(app, app !== "");
            }
            return { ...created, app, cwd };
        } catch (err) {
            if (!remember) {
                throw err;
            }
            await launcher.rememberApp("", false);
            const created = await createTTY({ mode: "shell", cwd, cols: size.cols, rows: size.rows }, undefined, myWindow);
            return { ...created, app: "", cwd };
        }
    }

    // Closes the view's socket; the view keeps its generation.
    const closeSocket = (view: View) => {
        if (view.attach) {
            try {
                view.attach.dispose();
            } catch {
                // already disposed
            }
            view.attach = null;
        }
        if (view.ws) {
            view.ws.onclose = null;
            try {
                view.ws.close();
            } catch {
                // ignore
            }
            view.ws = null;
        }
        view.tty = "";
    };

    const clearViewError = (view: View) => {
        view.error?.remove();
        view.error = null;
    };

    // Stops a view showing anything. Its pane tab's program keeps running.
    const detachView = (view: View) => {
        view.gen++;
        view.want = "";
        view.attaching = false;
        closeSocket(view);
        clearViewError(view);
    };

    // A failure of one view's session shows in that view with a Retry, so
    // the strip and the other view stay usable. A host that is gone takes
    // the whole panel.
    const showViewError = (view: View, err: unknown) => {
        if (err instanceof NativeUnavailable) {
            showSetup(err.message);
            return;
        }
        clearViewError(view);
        const box = document.createElement("div");
        box.className = "at-view__error";
        box.setAttribute("role", "alert");
        const text = document.createElement("p");
        text.className = "at-setup__error";
        text.textContent = typeof err === "string" ? err : (err as Error).message;
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "at-btn at-btn--primary";
        retry.textContent = "Retry";
        retry.addEventListener("click", () => {
            detachView(view);
            void showView(view.slot, false);
        });
        box.append(text, retry);
        view.host.appendChild(box);
        view.error = box;
    };

    // Attaches the view to the pane tab id. A pane tab whose session ended
    // gets a new one, which keeps the pane tab's grants.
    async function attachView(view: View, gen: number, id: string): Promise<boolean> {
        if (gen !== view.gen || !state) {
            return false;
        }

        let endpoint = await attachTTY(id, myWindow);
        if (!endpoint) {
            if (gen !== view.gen || !state || !hasTab(id)) {
                return false;
            }
            const deadId = id;
            const kind = tabApp(state, deadId);
            const size = view.fit.proposeDimensions();
            if (!size) {
                throw new Error("Terminal has no size yet");
            }
            // Same pane tab, new PTY session: it keeps the pane tab's grants.
            const created = await createTTY(optsFromAppId(kind, size, tabCwd(state, deadId)), tabPane(state, deadId), myWindow);
            if (gen !== view.gen || !state) {
                await destroyTTY(created.id);
                return false;
            }
            await ensureWindowAlive(windowId, created.id);
            state = replaceTabId(state, deadId, created.id, created.pane);
            view.want = created.id;
            statuses.delete(deadId);
            liveAt.delete(deadId);
            await saveState(state);
            refreshStrip();
            void loadFacts(created.id);
            endpoint = await attachTTY(created.id, myWindow);
            if (!endpoint) {
                throw new Error("Could not attach to terminal session");
            }
        }

        if (gen !== view.gen) {
            return false;
        }

        closeSocket(view);
        view.terminal.reset();

        const attachedId = endpoint.id;
        const ws = new WebSocket(endpoint.url);
        view.tty = attachedId;
        view.ws = ws;
        view.attach = attachPtySocket(view.terminal, ws, {
            isCurrent: () => gen === view.gen && view.ws === ws && ws.readyState === WebSocket.OPEN,
            onReady: () => view.reconnect.succeeded(),
            onClose: () => {
                if (gen !== view.gen || !state || desiredId(view.slot) !== attachedId) {
                    return;
                }
                const retrying = view.reconnect.schedule(() => {
                    void (async () => {
                        if (gen !== view.gen) {
                            return;
                        }
                        try {
                            await attachView(view, gen, attachedId);
                        } catch (err) {
                            if (gen === view.gen) {
                                showViewError(view, err);
                            }
                        } finally {
                            if (gen === view.gen) {
                                view.attaching = false;
                            }
                        }
                    })();
                });
                // Until the retry has run, the view counts as attaching, so
                // a change to the other view leaves it to the retry.
                view.attaching = retrying;
                if (!retrying) {
                    showViewError(view, RECONNECT_GAVE_UP);
                }
            },
        });

        const size = view.fit.proposeDimensions();
        if (size) {
            view.resize({ tty: attachedId, cols: size.cols, rows: size.rows });
        }

        if (gen !== view.gen) {
            return false;
        }
        if (view.slot === focusedSlot()) {
            view.terminal.focus();
        }
        return true;
    }

    // Brings the view in slot in line with state: attached to the pane tab
    // it should show, or detached and hidden. A view already attached,
    // connecting or waiting to reconnect to that pane tab is left alone.
    async function showView(slot: Slot, quiet: boolean): Promise<void> {
        const id = desiredId(slot);
        const view = id ? viewAt(slot) : views[slot];
        if (!view) {
            return;
        }
        if (!id) {
            if (view.want) {
                detachView(view);
            }
            return;
        }
        const connected = !!view.ws && (view.ws.readyState === WebSocket.CONNECTING || view.ws.readyState === WebSocket.OPEN);
        if (view.want === id && (view.attaching || connected)) {
            if (slot === focusedSlot()) {
                view.terminal.focus();
            }
            return;
        }
        const gen = ++view.gen;
        view.want = id;
        view.attaching = true;
        clearViewError(view);
        try {
            await attachView(view, gen, id);
        } catch (err) {
            if (gen !== view.gen || (quiet && err instanceof NativeUnavailable)) {
                return;
            }
            console.error("attach failed:", err);
            showViewError(view, err);
        } finally {
            if (gen === view.gen) {
                view.attaching = false;
            }
        }
    }

    // Shows what state says: one view or two, the focused one marked.
    function layoutViews() {
        const split = state?.split;
        const focused = focusedSlot();
        for (const slot of [0, 1] as const) {
            const host = viewHosts[slot];
            // Before there is a pane tab, the top view is there to be sized.
            host.hidden = state ? !desiredId(slot) : slot !== 0;
            host.classList.toggle("at-view--focused", !!split && slot === focused);
            host.style.flex = split ? `${slot === 0 ? split.ratio : 1 - split.ratio} 1 0` : "";
        }
        anchor!.classList.toggle("at-views--split", !!split);
        divider.hidden = !split;
        if (split) {
            divider.setAttribute("aria-valuenow", String(Math.round(split.ratio * 100)));
        }
        const title = state ? titles.get(state.activeId) : undefined;
        if (title) {
            document.title = `${title}  |  Agent Pane`;
        }
    }

    // Lays out the views and attaches each to what it should show.
    async function showState(quiet = true): Promise<void> {
        layoutViews();
        refreshStrip();
        await Promise.all(([0, 1] as const).map((slot) => showView(slot, quiet)));
    }

    // A view of the split was clicked or tabbed into: its pane tab is
    // focused, and typing, Send tab, Teach agent and the lock act on it.
    async function focusView(slot: Slot) {
        if (!state?.split) {
            return;
        }
        const next = focusSlot(state, slot);
        if (next === state) {
            return;
        }
        state = next;
        layoutViews();
        refreshStrip();
        await saveState(state);
    }

    async function switchTo(id: string) {
        if (!state || !hasTab(id)) {
            return;
        }
        const next = selectTab(state, id);
        if (next !== state) {
            ++changeGen;
            state = next;
            await saveState(state);
        }
        await showState();
    }

    async function moveTo(id: string, slot: number) {
        if (!state) {
            return;
        }
        const next = moveTab(state, id, slot);
        if (next === state) {
            return;
        }
        state = next;
        refreshStrip();
        await saveState(state);
    }

    // Opens a new pane tab in the focused view, or, with split, beside the
    // focused pane tab in a new split.
    async function newTab(appId?: string, cwd?: string, split = false) {
        if (!state) {
            return;
        }
        const size = focusedView()?.fit.proposeDimensions();
        if (!size) {
            return;
        }
        const gen = ++changeGen;
        let created: { id: string; url: string; pane?: string; app: string; cwd?: string };
        try {
            created = await openKind(appId ?? "", size, true, cwd);
            await ensureWindowAlive(windowId, created.id);
        } catch (err) {
            if (!(err instanceof NativeUnavailable)) {
                showSetup((err as Error).message);
            }
            return;
        }
        if (gen !== changeGen || !state) {
            await destroyTTY(created.id, created.pane);
            return;
        }
        const added: WindowTabState = {
            ...state,
            tabs: [...state.tabs, { id: created.id, app: created.app, cwd: created.cwd, pane: created.pane }],
        };
        state = split && !state.split
            ? splitWith(added, created.id, singleSlot, splitRatio)
            : selectTab(added, created.id);
        await saveState(state);
        void loadFacts(created.id);
        await showState();
    }

    async function closeTab(id: string) {
        if (!state) {
            return;
        }

        // Closing the pane tab revokes its grants along with its session.
        const pane = tabPane(state, id);
        const forget = () => {
            titles.delete(id);
            hostTitled.delete(id);
            statuses.delete(id);
            liveAt.delete(id);
        };
        if (!visibleIds(state).includes(id)) {
            await destroyTTY(id, pane);
            forget();
            const next = pruneTab(state, id);
            if (!next) {
                return;
            }
            state = next;
            await saveState(state);
            refreshStrip();
            return;
        }

        // In a split, the view beside it stays as it is, alone.
        if (state.split) {
            ++changeGen;
            singleSlot = splitSlot(state.split, otherInSplit(state.split, id)) ?? 0;
            const next = pruneTab(state, id);
            if (next) {
                state = next;
                await saveState(state);
            }
            await showState();
            await destroyTTY(id, pane);
            forget();
            return;
        }

        const idx = state.tabs.findIndex((tab) => tab.id === id);
        const neighbor = state.tabs[idx + 1] ?? state.tabs[idx - 1];

        if (!neighbor) {
            const size = focusedView()?.fit.proposeDimensions();
            if (!size) {
                await clearWindowState(windowId);
                showSetup("Terminal has no size yet");
                return;
            }
            const gen = ++changeGen;
            await destroyTTY(id, pane);
            forget();
            let created: { id: string; url: string; pane?: string };
            try {
                created = await createTTY({ mode: "shell", cols: size.cols, rows: size.rows }, undefined, myWindow);
                await ensureWindowAlive(windowId, created.id);
            } catch (err) {
                await clearWindowState(windowId);
                showSetup((err as Error).message);
                return;
            }
            if (gen !== changeGen) {
                await destroyTTY(created.id, created.pane);
                return;
            }
            state = { tabs: [{ id: created.id, app: "", pane: created.pane }], activeId: created.id };
            await saveState(state);
            void loadFacts(created.id);
            await showState(false);
            return;
        }

        ++changeGen;
        state = { ...state, tabs: state.tabs.filter((tab) => tab.id !== id), activeId: neighbor.id };
        await saveState(state);
        try {
            await showState();
        } finally {
            // The pane tab is gone from state whatever happened to its
            // neighbour, so its session and grant go too.
            await destroyTTY(id, pane);
            forget();
        }
    }

    // Split horizontally: shows a second pane tab below or above the
    // focused one; Single view returns to the focused one alone.
    splitButton.type = "button";
    splitButton.className = "at-split";
    splitButton.setAttribute("aria-haspopup", "menu");
    // Keep focus in the terminal instead of the button.
    splitButton.addEventListener("mousedown", (e) => e.preventDefault());
    splitButton.addEventListener("click", () => void onSplitButton());
    paintSplitButton();

    function paintSplitButton() {
        const split = !!state?.split;
        const painted = `${split} ${!state}`;
        if (painted === paintedSplit) {
            return;
        }
        paintedSplit = painted;
        const label = split ? "Single view" : "Split horizontally";
        splitButton.title = split ? "Single view: keep the focused pane tab, the other keeps running" : "Split horizontally: show two pane tabs, one above the other";
        splitButton.setAttribute("aria-label", label);
        splitButton.setAttribute("aria-pressed", String(split));
        splitButton.disabled = !state;
        splitButton.innerHTML = split
            ? `<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><rect x="1.5" y="1.5" width="11" height="11" rx="1.5" fill="none" stroke="currentColor"/></svg>`
            : `<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><rect x="1.5" y="1.5" width="11" height="11" rx="1.5" fill="none" stroke="currentColor"/><path d="M1.5 7h11" stroke="currentColor"/></svg>`;
    }

    let splitMenu: HTMLElement | null = null;
    const closeSplitMenu = () => {
        splitMenu?.remove();
        splitMenu = null;
        document.removeEventListener("pointerdown", outsideSplitMenu, true);
        document.removeEventListener("keydown", splitMenuKey, true);
    };
    const outsideSplitMenu = (e: Event) => {
        if (splitMenu && !splitMenu.contains(e.target as Node) && !splitButton.contains(e.target as Node)) {
            closeSplitMenu();
        }
    };
    const splitMenuKey = (e: KeyboardEvent) => {
        if (!splitMenu) {
            return;
        }
        const items = Array.from(splitMenu.querySelectorAll<HTMLButtonElement>("button"));
        if (e.key === "Escape") {
            e.preventDefault();
            closeSplitMenu();
            focusedView()?.terminal.focus();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            const step = e.key === "ArrowDown" ? 1 : -1;
            items[(at + step + items.length) % items.length]?.focus();
        }
    };

    async function onSplitButton() {
        if (splitMenu) {
            closeSplitMenu();
            return;
        }
        if (!state) {
            return;
        }
        if (state.split) {
            singleSlot = focusedSlot();
            state = unsplit(state);
            await saveState(state);
            await showState();
            return;
        }
        const others = state.tabs.filter((tab) => tab.id !== state!.activeId);
        // With no other pane tab, the launcher opens one for the split.
        if (others.length === 0) {
            await launcher.openMenu(true);
            return;
        }
        splitMenu = document.createElement("div");
        splitMenu.className = "at-launcher__menu at-split__menu";
        splitMenu.setAttribute("role", "menu");
        splitMenu.setAttribute("aria-label", "Show beside this pane tab");
        const item = (text: string, onPick: () => void) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "at-launcher__item";
            button.setAttribute("role", "menuitem");
            const label = document.createElement("span");
            label.className = "at-launcher__item-label";
            label.textContent = text;
            button.appendChild(label);
            button.addEventListener("click", () => {
                closeSplitMenu();
                onPick();
            });
            splitMenu!.appendChild(button);
        };
        for (const tab of others) {
            item(terminalName(tab.id), () => void splitBeside(tab.id));
        }
        item("New pane tab…", () => void launcher.openMenu(true));
        document.body.appendChild(splitMenu);
        const box = splitButton.getBoundingClientRect();
        splitMenu.style.right = `${Math.max(8, window.innerWidth - box.right)}px`;
        splitMenu.style.top = `${box.bottom + 4}px`;
        document.addEventListener("pointerdown", outsideSplitMenu, true);
        document.addEventListener("keydown", splitMenuKey, true);
        (splitMenu.firstElementChild as HTMLElement | null)?.focus();
    }

    async function splitBeside(other: string) {
        if (!state || state.split) {
            return;
        }
        const next = splitWith(state, other, singleSlot, splitRatio);
        if (next === state) {
            return;
        }
        ++changeGen;
        state = next;
        await saveState(state);
        await showState();
    }

    // The divider: drag it, or focus it and use the arrow keys.
    function setRatio(ratio: number) {
        if (!state?.split) {
            return;
        }
        splitRatio = clampRatio(ratio);
        state = { ...state, split: { ...state.split, ratio: splitRatio } };
        layoutViews();
    }
    // Only the panel's own record holds the divider's place.
    const saveRatio = () => {
        if (state) {
            void saveWindowState(windowId, state);
        }
    };
    divider.addEventListener("pointerdown", (e) => {
        if (!state?.split || e.button !== 0) {
            return;
        }
        e.preventDefault();
        divider.setPointerCapture(e.pointerId);
        divider.classList.add("at-split__divider--dragging");
        const box = anchor.getBoundingClientRect();
        const move = (ev: PointerEvent) => setRatio((ev.clientY - box.top) / box.height);
        const up = () => {
            divider.removeEventListener("pointermove", move);
            divider.removeEventListener("pointerup", up);
            divider.removeEventListener("pointercancel", up);
            divider.classList.remove("at-split__divider--dragging");
            saveRatio();
        };
        divider.addEventListener("pointermove", move);
        divider.addEventListener("pointerup", up);
        divider.addEventListener("pointercancel", up);
    });
    divider.addEventListener("keydown", (e) => {
        if (!state?.split) {
            return;
        }
        const next = ratioForKey(state.split.ratio, e.key);
        if (next === null) {
            return;
        }
        e.preventDefault();
        setRatio(next);
        saveRatio();
    });

    globalThis.onbeforeunload = () => {
        for (const view of liveViews()) {
            closeSocket(view);
        }
    };

    globalThis.onfocus = () => {
        // Don't steal focus from the agent menu, Settings or the divider.
        if (document.querySelector(".at-launcher__menu, .at-settings__menu") || document.activeElement === divider) {
            return;
        }
        focusedView()?.terminal.focus();
    };

    darkScheme.addEventListener("change", (event) => {
        for (const view of liveViews()) {
            void applyTheme(view.terminal, event.matches ? "dark" : "light");
        }
    });

    let createStarted = false;
    async function createInitial(size: TtyDimensions) {
        if (createStarted || state) {
            return;
        }
        createStarted = true;
        const gen = ++changeGen;
        try {
            const created = await createTTY({ mode: "shell", cols: size.cols, rows: size.rows }, undefined, myWindow);
            await ensureWindowAlive(windowId, created.id);
            if (gen !== changeGen) {
                await destroyTTY(created.id, created.pane);
                return;
            }
            state = { tabs: [{ id: created.id, app: "", pane: created.pane }], activeId: created.id };
            await saveState(state);
            void loadFacts(created.id);
            await showState();
        } catch (err) {
            if (gen === changeGen && !(err instanceof NativeUnavailable)) {
                showSetup((err as Error).message);
            }
        }
    }

    layoutViews();
    for (const slot of [0, 1] as const) {
        new ResizeObserver(() => {
            const view = views[slot];
            if (!view || viewHosts[slot].hidden) {
                return;
            }
            view.fit.fit();
            if (view.terminal.rows > 0) {
                view.terminal.refresh(0, view.terminal.rows - 1);
            }
            if (slot !== 0 || state) {
                return;
            }
            const size = view.fit.proposeDimensions();
            if (size) {
                void createInitial(size);
            }
        }).observe(viewHosts[slot]);
    }
    if (!state) {
        const size = topView.fit.proposeDimensions();
        if (size) {
            void createInitial(size);
        }
    }

    if (!state) {
        // Nothing to show here yet; the Running pane tabs list still is.
        void loadFacts(undefined, listedAtStart);
    }
    if (state) {
        refreshStrip();
        void loadFacts(undefined, listedAtStart);
        await showState(false);
    }
}

async function runSingleTerminal(
    anchor: HTMLElement,
    xtermConfig: Record<string, unknown>,
) {
    let activeTtyId = "";
    const scheduleResize = createResizeSender(sendResize);
    const terminal = new Terminal(xtermConfig);
    useBlockCursor(terminal);
    bindKeySequences(terminal);
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.loadAddon(new WebLinksAddon());
    terminal.open(anchor);

    terminal.onResize((size) => {
        if (!activeTtyId) {
            return;
        }
        scheduleResize({ tty: activeTtyId, cols: size.cols, rows: size.rows });
    });

    void useWebglRenderer(terminal);

    let ws: WebSocket | null = null;
    let ptyAttach: PtyAttachHandle | null = null;
    const reconnect = createReconnectBackoff();
    let ephemeralUnloading = false;
    let booting = false;

    const bindSocket = (socket: WebSocket, id: string) => {
        ptyAttach?.dispose();
        ws = socket;
        activeTtyId = id;
        ptyAttach = attachPtySocket(terminal, socket, {
            isCurrent: () => !ephemeralUnloading && ws === socket,
            onReady: () => reconnect.succeeded(),
            onClose: () => {
                if (ephemeralUnloading) {
                    return;
                }
                if (!reconnect.schedule(() => recover(id))) {
                    showSetup(RECONNECT_GAVE_UP);
                }
            },
        });
    };

    const recover = (id: string) => {
        if (ephemeralUnloading) {
            return;
        }
        void (async () => {
            try {
                const again = await attachTTY(id);
                if (again && !ephemeralUnloading) {
                    bindSocket(new WebSocket(again.url), again.id);
                    fitAddon.fit();
                    terminal.focus();
                    return;
                }
            } catch {
                // fall through
            }
            if (ephemeralUnloading) {
                return;
            }
            try {
                const size = fitAddon.proposeDimensions();
                if (!size) {
                    return;
                }
                const app = new URLSearchParams(location.search).get("app") || "";
                const created = await createTTY(optsFromAppId(app, size));
                bindSocket(new WebSocket(created.url), created.id);
                scheduleResize({ tty: created.id, cols: size.cols, rows: size.rows });
                terminal.focus();
            } catch (err) {
                console.error("shell recover failed:", err);
            }
        })();
    };

    watchTerminalBox(anchor, terminal, fitAddon, () => {
        if (activeTtyId || booting) {
            return;
        }
        const size = fitAddon.proposeDimensions();
        if (!size) {
            return;
        }
        booting = true;
        void (async () => {
            try {
                const tty = await createEphemeralTTY(size);
                if (ephemeralUnloading) {
                    return;
                }
                bindSocket(new WebSocket(tty.url), tty.id);
                terminal.focus();
            } catch (err) {
                showSetup((err as Error).message);
            }
        })();
    });

    globalThis.onbeforeunload = () => {
        ephemeralUnloading = true;
        ptyAttach?.dispose();
        ptyAttach = null;
        if (ws) {
            try {
                ws.close();
            } catch {
                // ignore
            }
        }
    };
    terminal.onTitleChange((title) => {
        document.title = `${title}  |  Agent Pane`;
    });
    globalThis.onfocus = () => {
        terminal.focus();
    };
    darkScheme.addEventListener("change", (event) => void applyTheme(terminal, event.matches ? "dark" : "light"));
    terminal.focus();
}

void main();
