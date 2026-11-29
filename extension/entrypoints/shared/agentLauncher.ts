import { iconMarkup } from "./agentIcons";
import type { AgentInfo, RequestChooseFolder, RequestConfigGet, ResponseChooseFolder, ResponseConfigGet } from "./rpc";
import type { CreateTTYOpts, TtyDimensions } from "./windowTabs";

const LAST_APP_KEY = "agent-pane.lastApp";
const RECENT_KEY = "agent-pane.menuRecent";
const SHELL_ID = "";

export type LauncherController = {
    setLaunchEnabled: (enabled: boolean) => void;
    refreshCatalog: () => Promise<void>;
    rememberApp: (appId: string, bump: boolean) => Promise<void>;
    /** Opens the agent menu; with split, the pane tab picked opens in a split. */
    openMenu: (split?: boolean) => Promise<void>;
};

export type MenuAgent = Pick<AgentInfo, "id" | "name" | "icon" | "enabled" | "available">;

function byName(a: MenuAgent, b: MenuAgent): number {
    const name = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    if (name !== 0) {
        return name;
    }
    return a.id.localeCompare(b.id);
}

/** A–Z, or recently opened first with the rest still A–Z. Terminal is not in this list. */
export function orderMenu(agents: MenuAgent[], recent: string[], alphabetical: boolean): MenuAgent[] {
    const visible = agents.filter((agent) => agent.enabled && agent.available);
    if (alphabetical) {
        return [...visible].sort(byName);
    }
    const left = new Map(visible.map((agent) => [agent.id, agent]));
    const bumped: MenuAgent[] = [];
    for (const id of recent) {
        const agent = left.get(id);
        if (!agent) {
            continue;
        }
        bumped.push(agent);
        left.delete(id);
    }
    return [...bumped, ...[...left.values()].sort(byName)];
}

export function bumpRecent(recent: string[], id: string): string[] {
    if (!id) {
        return recent.filter((item) => item);
    }
    return [id, ...recent.filter((item) => item && item !== id)];
}

export async function loadLastApp(): Promise<string> {
    const stored = await browser.storage.local.get<{ [LAST_APP_KEY]?: string }>(LAST_APP_KEY);
    const v = stored[LAST_APP_KEY];
    return typeof v === "string" ? v : SHELL_ID;
}

export async function saveLastApp(appId: string): Promise<void> {
    await browser.storage.local.set({ [LAST_APP_KEY]: appId });
}

async function loadRecent(): Promise<string[]> {
    const stored = await browser.storage.local.get<{ [RECENT_KEY]?: string[] }>(RECENT_KEY);
    const v = stored[RECENT_KEY];
    if (!Array.isArray(v)) {
        return [];
    }
    return v.filter((id) => typeof id === "string" && id);
}

async function saveRecent(ids: string[]): Promise<void> {
    await browser.storage.local.set({ [RECENT_KEY]: ids });
}

type Catalog = {
    agents: AgentInfo[];
    alphabetical: boolean;
};

async function fetchCatalog(): Promise<Catalog> {
    const resp = await browser.runtime.sendMessage<RequestConfigGet, ResponseConfigGet>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "config.get",
        params: undefined,
    });
    if ("error" in resp || !Array.isArray(resp.result.agents)) {
        return { agents: [], alphabetical: false };
    }
    const agents = resp.result.agents.filter((agent) => agent && typeof agent.id === "string" && agent.id);
    const alphabetical = resp.result.config?.agentMenuAlphabetical === true;
    return { agents, alphabetical };
}

export function resolveLastApp(last: string, agents: MenuAgent[]): string {
    if (!last || last === "terminal") {
        return SHELL_ID;
    }
    const hit = agents.find((agent) => agent.id === last && agent.enabled && agent.available);
    return hit ? hit.id : SHELL_ID;
}

export function optsFromAppId(appId: string, size: TtyDimensions, cwd?: string): CreateTTYOpts {
    const dir = cwd ? { cwd } : {};
    if (!appId) {
        return { mode: "shell", ...dir, cols: size.cols, rows: size.rows };
    }
    return { mode: "app", app: appId, ...dir, cols: size.cols, rows: size.rows };
}

export async function chooseFolder(): Promise<string> {
    const resp = await browser.runtime.sendMessage<RequestChooseFolder, ResponseChooseFolder>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "dialog.chooseFolder",
        params: undefined,
    });
    if ("error" in resp) {
        throw new Error(resp.error.message);
    }
    if (typeof resp.result?.path !== "string") {
        throw new Error("Folder picker returned no path");
    }
    return resp.result.path.trim();
}

export function mountAgentLauncher(
    host: HTMLElement,
    handlers: {
        /** split: the pane tab opens in a split beside the focused one. */
        onLaunch: (appId: string, cwd?: string, split?: boolean) => void;
        canLaunch: () => boolean;
        onCatalog: (agents: AgentInfo[]) => void;
    },
): LauncherController {
    host.classList.add("at-launcher");
    host.replaceChildren();

    let agents: AgentInfo[] = [];
    let alphabetical = false;
    let recent: string[] = [];
    let lastApp = SHELL_ID;
    let menuOpen = false;
    // The open menu was opened for a new pane tab in a split.
    let menuSplit = false;
    let launchEnabled = true;
    let menuEl: HTMLElement | null = null;
    let menuItems: HTMLButtonElement[] = [];
    let search: HTMLInputElement | null = null;

    const primary = document.createElement("button");
    primary.type = "button";
    primary.className = "at-launcher__primary";
    primary.title = "New terminal";
    primary.setAttribute("aria-label", "New terminal");

    const chevron = document.createElement("button");
    chevron.type = "button";
    chevron.className = "at-launcher__chevron";
    chevron.title = "Choose agent";
    chevron.setAttribute("aria-label", "Choose agent");
    chevron.setAttribute("aria-haspopup", "dialog");
    chevron.setAttribute("aria-expanded", "false");
    chevron.innerHTML = `<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    const agentById = (id: string) => agents.find((agent) => agent.id === id);

    const labelFor = (id: string) => {
        if (id === SHELL_ID) {
            return "Terminal";
        }
        return agentById(id)?.name || id;
    };

    const iconEl = (id: string): HTMLElement => {
        const wrap = document.createElement("span");
        wrap.className = "at-launcher__icon";
        const agent = id ? agentById(id) : undefined;
        wrap.innerHTML = iconMarkup(agent?.icon || "", id === SHELL_ID);
        return wrap;
    };

    const paintPrimary = () => {
        primary.replaceChildren(iconEl(lastApp));
        const plus = document.createElement("span");
        plus.className = "at-launcher__plus";
        plus.textContent = "+";
        primary.appendChild(plus);
        primary.title = `New ${labelFor(lastApp)}`;
        primary.setAttribute("aria-label", `New ${labelFor(lastApp)}`);
        primary.disabled = !launchEnabled;
    };

    const closeMenu = () => {
        if (!menuOpen) {
            return;
        }
        menuOpen = false;
        chevron.setAttribute("aria-expanded", "false");
        menuEl?.remove();
        menuEl = null;
        menuItems = [];
        search = null;
        window.removeEventListener("resize", positionMenu);
        document.removeEventListener("pointerdown", onDocPointer, true);
        document.removeEventListener("keydown", onMenuKey, true);
        chevron.focus({ preventScroll: true });
    };

    const onDocPointer = (e: PointerEvent) => {
        const t = e.target as Node;
        if (host.contains(t) || menuEl?.contains(t)) {
            return;
        }
        closeMenu();
    };

    const positionMenu = () => {
        if (!menuEl) {
            return;
        }
        const r = chevron.getBoundingClientRect();
        const width = Math.min(340, window.innerWidth - 16);
        menuEl.style.width = `${width}px`;
        menuEl.style.maxHeight = `${Math.max(0, window.innerHeight - r.bottom - 12)}px`;
        menuEl.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
        menuEl.style.top = `${r.bottom + 4}px`;
    };

    const selectItem = async (appId: string, cwd?: string, split = false) => {
        if (cwd === undefined) {
            await remember(appId, false);
            closeMenu();
            if (handlers.canLaunch()) {
                handlers.onLaunch(appId, undefined, split);
            }
            return;
        }
        closeMenu();
        let picked = "";
        try {
            picked = await chooseFolder();
        } catch (err) {
            console.error("agent-pane:", err);
            return;
        }
        if (!picked || !handlers.canLaunch()) {
            return;
        }
        await remember(appId, false);
        handlers.onLaunch(appId, picked, split);
    };

    const onMenuKey = (e: KeyboardEvent) => {
        if (!menuOpen) {
            return;
        }
        if (e.key === "Escape") {
            e.preventDefault();
            closeMenu();
            return;
        }
        const visible = menuItems.filter(item => !item.hidden);
        const index = visible.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = e.key === "ArrowDown" ? index + 1 : (index < 0 ? visible.length : index) - 1;
            if (visible.length) {
                visible[(next + visible.length) % visible.length]?.focus();
            }
        } else if (e.key === "Enter" && e.target === search) {
            e.preventDefault();
            visible[0]?.click();
        }
    };

    const menuIds = () => [...orderMenu(agents, recent, alphabetical).map((agent) => agent.id), SHELL_ID];

    const openMenu = async (split = false) => {
        if (menuOpen) {
            closeMenu();
            return;
        }
        menuSplit = split;
        await reload();
        if (menuOpen) return;
        menuEl = document.createElement("div");
        menuEl.className = "at-launcher__menu";
        menuEl.setAttribute("role", "dialog");
        menuEl.setAttribute("aria-label", "New pane tab");
        const heading = document.createElement("h2");
        heading.textContent = "New pane tab";
        const field = document.createElement("input");
        search = field;
        search.type = "search";
        search.placeholder = "Search agents…";
        search.setAttribute("aria-label", "Search agents");
        const empty = document.createElement("p");
        empty.textContent = "No matching agents";
        empty.hidden = true;
        menuEl.append(heading, search, empty);
        field.addEventListener("input", () => {
            const query = field.value.trim().toLowerCase();
            for (const item of menuItems) {
                item.hidden = !item.textContent?.toLowerCase().includes(query);
            }
            empty.hidden = menuItems.some(item => !item.hidden);
        });

        const ids = menuIds();
        menuItems = [];
        ids.forEach((id) => {
            const item = document.createElement("button");
            item.type = "button";
            item.className = "at-launcher__item";
            item.setAttribute("aria-label", labelFor(id));
            item.appendChild(iconEl(id));
            const text = document.createElement("span");
            text.className = "at-launcher__item-label";
            text.textContent = labelFor(id);
            const command = agentById(id)?.command;
            if (command) {
                const detail = document.createElement("small");
                detail.textContent = command;
                text.appendChild(detail);
            }
            item.appendChild(text);
            if (id === lastApp) {
                const check = document.createElement("span");
                check.className = "at-launcher__check";
                check.textContent = "✓";
                item.appendChild(check);
            }
            item.addEventListener("click", (event) => {
                void selectItem(id, event.shiftKey ? "" : undefined, menuSplit);
            });
            menuEl!.appendChild(item);
            menuItems.push(item);
        });

        const hint = document.createElement("div");
        hint.className = "at-launcher__hint";
        hint.textContent = menuSplit
            ? "Opens in the split. shift+click to launch in a folder"
            : "shift+click to launch in a folder";
        menuEl.appendChild(hint);

        document.body.appendChild(menuEl);
        positionMenu();
        menuOpen = true;
        chevron.setAttribute("aria-expanded", "true");
        document.addEventListener("pointerdown", onDocPointer, true);
        document.addEventListener("keydown", onMenuKey, true);
        window.addEventListener("resize", positionMenu);
        search.focus();
    };

    const remember = async (appId: string, bump: boolean) => {
        lastApp = resolveLastApp(appId, agents);
        await saveLastApp(lastApp);
        if (bump && lastApp) {
            recent = bumpRecent(recent, lastApp);
            await saveRecent(recent);
        }
        paintPrimary();
    };

    const reload = async () => {
        const catalog = await fetchCatalog();
        agents = catalog.agents;
        handlers.onCatalog(agents);
        alphabetical = catalog.alphabetical;
        recent = await loadRecent();
        lastApp = resolveLastApp(await loadLastApp(), agents);
        await saveLastApp(lastApp);
        paintPrimary();
    };

    primary.addEventListener("click", (event) => {
        if (!launchEnabled || !handlers.canLaunch()) {
            return;
        }
        void selectItem(lastApp, event.shiftKey ? "" : undefined);
    });
    chevron.addEventListener("click", () => void openMenu());

    host.appendChild(primary);
    host.appendChild(chevron);
    paintPrimary();
    void reload();

    return {
        setLaunchEnabled(enabled: boolean) {
            launchEnabled = enabled;
            primary.disabled = !enabled;
        },
        refreshCatalog: reload,
        rememberApp: remember,
        openMenu: (split?: boolean) => openMenu(split),
    };
}
