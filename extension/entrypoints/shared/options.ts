import { applyInterfaceTheme } from "./interfaceTheme";
import type {
    AgentInfo,
    RequestBrowserStatus,
    RequestConfigGet,
    RequestConfigSet,
    ResponseConfigGet,
    ResponseBrowserStatus,
    ResponseConfigSet,
} from "./rpc";
import { type BrowserReport, browserReportFromResponse, browserStatusLabel } from "./browserControl";
import { clampFontSize } from "./fontSize";
import { normalizeTerminalBackend } from "./terminalBackend";
import { THEME_DEFAULT, allThemeOptions, darkThemeSetting } from "./themes";
import {
    BLOCKED_DOMAINS_KEY,
    type BlockedDomainEdit,
    blockedDomainsFromConfig,
    createBlockedDomainEditor,
    normalizeBlockedDomains,
    parseBlockedDomain,
} from "./blockedDomains";

const form = document.getElementById("settings-form") as HTMLFormElement;
const statusEl = document.getElementById("status") as HTMLDivElement;
const configPathEl = document.getElementById("config-path") as HTMLParagraphElement;
const commandEl = document.getElementById("command") as HTMLInputElement;
const argsEl = document.getElementById("args") as HTMLInputElement;
const themeEl = document.getElementById("theme") as HTMLSelectElement;
const themeDarkEl = document.getElementById("themeDark") as HTMLSelectElement;
const terminalBackendEl = document.getElementById("terminalBackend") as HTMLSelectElement;
const fontSizeEl = document.getElementById("fontSize") as HTMLInputElement;
const envEl = document.getElementById("env") as HTMLTextAreaElement;
const cwdEl = document.getElementById("cwd") as HTMLInputElement;
const agentsEl = document.getElementById("agents") as HTMLDivElement;
const alphabeticalEl = document.getElementById("agentMenuAlphabetical") as HTMLInputElement;
const blockedInputEl = document.getElementById("blockedDomainInput") as HTMLInputElement;
const blockedAddEl = document.getElementById("blockedDomainAdd") as HTMLButtonElement;
const blockedListEl = document.getElementById("blockedDomains") as HTMLUListElement;
const browserItemsEl = document.getElementById("browserItems") as HTMLUListElement;
const browserRefreshEl = document.getElementById("browserRefresh") as HTMLButtonElement;

let loadedConfig: Record<string, unknown> = {};
let knownAgents: AgentInfo[] = [];

// Only bundle the three colors the preview uses from each shipped host theme.
const backgrounds = import.meta.glob<string>("../../../internal/cmd/themes/*.json", { eager: true, import: "background" });
const foregrounds = import.meta.glob<string>("../../../internal/cmd/themes/*.json", { eager: true, import: "foreground" });
const accents = import.meta.glob<string>("../../../internal/cmd/themes/*.json", { eager: true, import: "green" });
const swatches = document.getElementById("theme-swatches")!;
const preview = document.getElementById("theme-preview")!;

const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");

function previewTheme() {
    const effectiveTheme = (darkScheme.matches && themeDarkEl.value) || themeEl.value;
    const effectiveKey = `../../../internal/cmd/themes/${effectiveTheme}.json`;
    applyInterfaceTheme(backgrounds[effectiveKey], foregrounds[effectiveKey]);
    const key = `../../../internal/cmd/themes/${themeEl.value}.json`;
    preview.style.backgroundColor = backgrounds[key] ?? "";
    preview.style.color = foregrounds[key] ?? "";
    preview.style.setProperty("--sample-accent", accents[key] ?? "currentColor");
    preview.style.fontSize = `${clampFontSize(fontSizeEl.value)}px`;
    for (const button of swatches.querySelectorAll("button")) {
        button.setAttribute("aria-pressed", String(button.value === themeEl.value));
    }
}

function renderSwatches() {
    swatches.replaceChildren();
    for (const choice of Array.from(themeEl.options)) {
        const name = choice.value;
        if (!(`../../../internal/cmd/themes/${name}.json` in backgrounds)) continue;
        const key = `../../../internal/cmd/themes/${name}.json`;
        const button = document.createElement("button");
        button.type = "button";
        button.value = name;
        button.textContent = choice.text;
        button.style.setProperty("--swatch-bg", backgrounds[key] ?? null);
        button.style.setProperty("--swatch-accent", accents[key] ?? null);
        button.addEventListener("click", () => {
            themeEl.value = name;
            previewTheme();
        });
        swatches.append(button);
    }
    previewTheme();
}

themeEl.addEventListener("change", previewTheme);
themeDarkEl.addEventListener("change", previewTheme);
darkScheme.addEventListener("change", previewTheme);
fontSizeEl.addEventListener("input", previewTheme);

function setStatus(message: string, kind: "ok" | "error" | "" = "") {
    statusEl.hidden = !message;
    statusEl.textContent = message;
    statusEl.className = "at-status" + (kind ? ` at-status--${kind}` : "");
}

function envToText(env: unknown): string {
    if (!env || typeof env !== "object") {
        return "";
    }
    return Object.entries(env as Record<string, unknown>)
        .map(([k, v]) => `${k}=${String(v ?? "")}`)
        .join("\n");
}

function textToEnv(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) {
            continue;
        }
        const eq = trimmed.indexOf("=");
        if (eq <= 0) {
            continue;
        }
        out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
    }
    return out;
}

function renderAgents(agents: AgentInfo[]) {
    agentsEl.replaceChildren();
    const sorted = [...agents].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    for (const agent of sorted) {
        const row = document.createElement("label");
        row.className = "at-agent";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = agent.enabled;
        box.dataset.id = agent.id;
        row.appendChild(box);
        const name = document.createElement("span");
        name.textContent = agent.name || agent.id;
        row.appendChild(name);
        if (!agent.available) {
            const note = document.createElement("span");
            note.className = "at-agent__missing";
            note.textContent = "not on PATH";
            row.appendChild(note);
        }
        agentsEl.appendChild(row);
    }
}

function agentOverrides(): Record<string, unknown> {
    const current = loadedConfig.agents;
    const out: Record<string, unknown> = current && typeof current === "object"
        ? { ...(current as Record<string, unknown>) }
        : {};
    for (const box of agentsEl.querySelectorAll<HTMLInputElement>("input[type=checkbox][data-id]")) {
        const id = box.dataset.id;
        if (!id) {
            continue;
        }
        const prev = out[id];
        const entry: Record<string, unknown> = prev && typeof prev === "object"
            ? { ...(prev as Record<string, unknown>) }
            : {};
        entry.enabled = box.checked;
        out[id] = entry;
    }
    return out;
}

function renderBlockedDomains(domains: string[]) {
    blockedListEl.replaceChildren();
    if (domains.length === 0) {
        const empty = document.createElement("li");
        empty.textContent = "No blocked domains.";
        blockedListEl.appendChild(empty);
        return;
    }
    for (const domain of domains) {
        const row = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = domain;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "at-btn";
        remove.textContent = "Remove";
        remove.setAttribute("aria-label", `Remove ${domain}`);
        remove.addEventListener("click", () => void editBlockedDomains({ remove: domain }, `Removed ${domain}.`));
        row.append(name, remove);
        blockedListEl.appendChild(row);
    }
}

// Each edit reads the stored list, so edits from this page made before an
// earlier save answered, and edits from another Options page, are kept.
const blockedDomainEditor = createBlockedDomainEditor({
    load: async () => blockedDomainsFromConfig(await browser.runtime.sendMessage<RequestConfigGet, ResponseConfigGet>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "config.get",
        params: undefined,
    })),
    save: async (domains) => {
        const resp = await browser.runtime.sendMessage<RequestConfigSet, ResponseConfigSet>({
            jsonrpc: "2.0",
            id: crypto.randomUUID(),
            method: "config.set",
            params: { config: { [BLOCKED_DOMAINS_KEY]: domains } },
        });
        if ("error" in resp) {
            throw new Error(resp.error.message);
        }
        loadedConfig = { ...loadedConfig, ...resp.result.config };
        renderBlockedDomains(normalizeBlockedDomains(loadedConfig[BLOCKED_DOMAINS_KEY]));
    },
});

// The list saves on its own, at once, so a new block applies to reads
// without waiting for the form's Save.
async function editBlockedDomains(edit: BlockedDomainEdit, done: string) {
    setStatus("Saving…");
    try {
        await blockedDomainEditor(edit);
    } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err), "error");
        return;
    }
    setStatus(done, "ok");
}

function addBlockedDomain() {
    const parsed = parseBlockedDomain(blockedInputEl.value);
    if ("error" in parsed) {
        setStatus(parsed.error, "error");
        return;
    }
    blockedInputEl.value = "";
    void editBlockedDomains({ add: parsed.domain }, `Blocked ${parsed.domain} and its subdomains.`);
}

function renderBrowserMessage(text: string) {
    const row = document.createElement("li");
    row.textContent = text;
    browserItemsEl.replaceChildren(row);
}

function renderBrowserReport(report: BrowserReport) {
    browserItemsEl.replaceChildren();
    for (const item of report.items) {
        const row = document.createElement("li");
        row.className = `at-browser__item at-browser__item--${item.status}`;
        const head = document.createElement("div");
        head.className = "at-browser__head";
        const name = document.createElement("strong");
        name.textContent = item.optional ? `${item.name} (optional)` : item.name;
        const state = document.createElement("span");
        state.className = "at-browser__state";
        state.textContent = browserStatusLabel(item.status);
        head.append(name, state);
        row.appendChild(head);
        if (item.detail) {
            const detail = document.createElement("p");
            detail.className = "at-field__help";
            detail.textContent = item.detail;
            row.appendChild(detail);
        }
        for (const command of item.commands ?? []) {
            const code = document.createElement("code");
            code.className = "at-browser__command";
            code.textContent = command;
            row.appendChild(code);
        }
        if (item.url) {
            const url = item.url;
            const open = document.createElement("button");
            open.type = "button";
            open.className = "at-btn";
            open.textContent = item.urlLabel ?? "Open";
            open.title = url;
            open.addEventListener("click", () => void browser.tabs.create({ url }));
            row.appendChild(open);
        }
        browserItemsEl.appendChild(row);
    }
}

// What is set up for browser control, from the same report as
// `agent-pane setup browser`. Nothing here installs anything.
async function loadBrowserStatus() {
    browserRefreshEl.disabled = true;
    renderBrowserMessage("Checking…");
    let resp: ResponseBrowserStatus | undefined;
    try {
        resp = await browser.runtime.sendMessage<RequestBrowserStatus, ResponseBrowserStatus>({
            jsonrpc: "2.0",
            id: crypto.randomUUID(),
            method: "browser.status",
            params: undefined,
        });
    } catch {
        resp = undefined;
    }
    const answer = browserReportFromResponse(resp);
    if ("error" in answer) {
        renderBrowserMessage(answer.error);
    } else {
        renderBrowserReport(answer.report);
    }
    browserRefreshEl.disabled = false;
}

function parseArgs(raw: string): string[] {
    return raw
        .trim()
        .split(/\s+/)
        .filter(Boolean);
}

async function load() {
    setStatus("Loading…");
    const resp = await browser.runtime.sendMessage<RequestConfigGet, ResponseConfigGet>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "config.get",
        params: undefined,
    });

    if ("error" in resp) {
        setStatus(resp.error.message, "error");
        return;
    }

    const { config, themes, path, agents } = resp.result;
    loadedConfig = config;
    knownAgents = Array.isArray(agents) ? agents : [];
    configPathEl.textContent = path;

    themeEl.replaceChildren();
    for (const choice of allThemeOptions(themes ?? [])) {
        const opt = document.createElement("option");
        opt.value = choice.value;
        opt.textContent = choice.label;
        themeEl.appendChild(opt);
    }
    themeEl.value = typeof config.theme === "string" ? config.theme : THEME_DEFAULT;
    if (!themeEl.value) {
        themeEl.value = THEME_DEFAULT;
    }

    const darkTheme = darkThemeSetting(config);
    const sameAsTheme = document.createElement("option");
    sameAsTheme.value = "";
    sameAsTheme.textContent = "Same as Theme";
    themeDarkEl.replaceChildren(sameAsTheme);
    for (const choice of allThemeOptions(themes ?? [])) {
        const opt = document.createElement("option");
        opt.value = choice.value;
        opt.textContent = choice.label;
        themeDarkEl.appendChild(opt);
    }
    themeDarkEl.value = themes?.includes(darkTheme) ? darkTheme : "";

    commandEl.value = String(config.command ?? "");
    const args = Array.isArray(config.args) ? (config.args as string[]) : [];
    argsEl.value = args.join(" ");

    const xterm = (config.xterm && typeof config.xterm === "object")
        ? config.xterm as Record<string, unknown>
        : {};
    fontSizeEl.value = String(clampFontSize(xterm.fontSize ?? 13));
    terminalBackendEl.value = normalizeTerminalBackend(config.terminalBackend);
    envEl.value = envToText(config.env);
    cwdEl.value = typeof config.cwd === "string" ? config.cwd : "";
    alphabeticalEl.checked = config.agentMenuAlphabetical === true;
    renderAgents(knownAgents);
    renderBlockedDomains(normalizeBlockedDomains(config[BLOCKED_DOMAINS_KEY]));
    blockedInputEl.disabled = false;
    blockedAddEl.disabled = false;
    renderSwatches();
    setStatus("");
}

async function save(event: Event) {
    event.preventDefault();
    setStatus("Saving…");

    const config: Record<string, unknown> = {
        command: commandEl.value.trim() || undefined,
        args: parseArgs(argsEl.value),
        theme: themeEl.value,
        themeDark: themeDarkEl.value || null,
        env: textToEnv(envEl.value),
        cwd: cwdEl.value.trim() || null,
        xterm: {
            fontSize: clampFontSize(fontSizeEl.value),
        },
        agents: agentOverrides(),
        agentMenuAlphabetical: alphabeticalEl.checked,
        terminalBackend: normalizeTerminalBackend(terminalBackendEl.value),
    };

    const resp = await browser.runtime.sendMessage<RequestConfigSet, ResponseConfigSet>({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "config.set",
        params: { config },
    });

    if ("error" in resp) {
        setStatus(resp.error.message, "error");
        return;
    }

    loadedConfig = { ...loadedConfig, ...resp.result.config };
    setStatus("Saved. Open a new side-panel session to apply.", "ok");
}

form.addEventListener("submit", (e) => void save(e));
browserRefreshEl.addEventListener("click", () => void loadBrowserStatus());
blockedAddEl.addEventListener("click", addBlockedDomain);
blockedInputEl.addEventListener("keydown", (e) => {
    // Enter adds the entry instead of submitting the form.
    if (e.key === "Enter") {
        e.preventDefault();
        addBlockedDomain();
    }
});

void load();
void loadBrowserStatus();
