import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import xterm from "@xterm/xterm";
import { attachPtySocket } from "../entrypoints/shared/ptyAttach.ts";
import {
    DEFAULT_SPLIT_RATIO,
    MAX_SPLIT_RATIO,
    MIN_SPLIT_RATIO,
    checkedSplit,
    clampRatio,
    createResizeSender,
    focusSlot,
    ratioForKey,
    replaceSplitId,
    selectTab,
    selectInSlot,
    splitSlot,
    splitWith,
    unsplit,
    visibleIds,
} from "../entrypoints/shared/splitView.ts";

const { Terminal } = xterm;
const write = (terminal, data) => new Promise(resolve => terminal.write(data, resolve));
const state = (activeId, ...ids) => ({ tabs: ids.map((id) => ({ id, app: "" })), activeId });

test("splitting keeps the focused pane tab in its view and focuses the one shown beside it", () => {
    const single = state("a", "a", "b", "c");
    assert.deepEqual(visibleIds(single), ["a"]);

    const below = splitWith(single, "c");
    assert.deepEqual(below.split, { top: "a", bottom: "c", ratio: DEFAULT_SPLIT_RATIO });
    assert.equal(below.activeId, "c");
    assert.deepEqual(visibleIds(below), ["a", "c"]);

    // A single view showing the bottom slot keeps it there.
    const above = splitWith(single, "b", 1, 0.3);
    assert.deepEqual(above.split, { top: "b", bottom: "a", ratio: 0.3 });

    assert.equal(splitWith(single, "a"), single, "a pane tab cannot be shown beside itself");
    assert.equal(splitWith(single, "gone"), single);
    assert.equal(splitWith(below, "b"), below, "exactly two views");
});

test("selecting a shown pane tab focuses it; another replaces the focused view's", () => {
    const split = splitWith(state("a", "a", "b", "c"), "b");
    assert.equal(split.activeId, "b");

    const focusedTop = selectTab(split, "a");
    assert.equal(focusedTop.activeId, "a");
    assert.deepEqual(focusedTop.split, split.split, "focusing does not move anything");

    const replaced = selectTab(focusedTop, "c");
    assert.equal(replaced.activeId, "c");
    assert.deepEqual(replaced.split, { top: "c", bottom: "b", ratio: DEFAULT_SPLIT_RATIO });

    assert.equal(selectTab(split, "b"), split);
    assert.equal(selectTab(split, "gone"), split);
    assert.equal(selectTab(state("a", "a", "b"), "b").activeId, "b");
});

test("each tab bar targets its own view independently of terminal focus", () => {
    const split = splitWith(state("a", "a", "b", "c"), "b");
    const top = selectInSlot(split, 0, "c");
    assert.deepEqual(visibleIds(top), ["c", "b"]);
    assert.equal(top.activeId, "c");
    const bottom = selectInSlot(top, 1, "a");
    assert.deepEqual(visibleIds(bottom), ["c", "a"]);
    const swapped = selectInSlot(bottom, 1, "c");
    assert.deepEqual(visibleIds(swapped), ["a", "c"]);
    assert.equal(swapped.activeId, "c");
    assert.equal(selectInSlot(swapped, 0, "gone"), swapped);
});

test("focus moves between the views, and a single view keeps the focused pane tab", () => {
    const split = splitWith(state("a", "a", "b"), "b");
    assert.equal(focusSlot(split, 0).activeId, "a");
    assert.equal(focusSlot(split, 1), split);
    assert.equal(splitSlot(split.split, "a"), 0);
    assert.equal(splitSlot(split.split, "b"), 1);
    assert.equal(splitSlot(split.split, "c"), null);

    const single = unsplit(focusSlot(split, 0));
    assert.equal(single.split, undefined);
    assert.equal(single.activeId, "a");
    assert.deepEqual(single.tabs, split.tabs, "both pane tabs stay");
});

test("a saved split that no longer holds is dropped, and single-view state is kept as it is", () => {
    const single = state("a", "a", "b");
    assert.equal(checkedSplit(single), single);

    const kept = checkedSplit({ ...single, split: { top: "a", bottom: "b", ratio: 2 } });
    assert.deepEqual(kept.split, { top: "a", bottom: "b", ratio: MAX_SPLIT_RATIO });
    assert.deepEqual(checkedSplit({ ...single, split: { top: "a", bottom: "b" } }).split.ratio, DEFAULT_SPLIT_RATIO);

    for (const split of [
        { top: "a", bottom: "gone", ratio: 0.5 },
        { top: "a", bottom: "a", ratio: 0.5 },
        "a,b",
        null,
    ]) {
        const checked = checkedSplit({ ...single, split });
        assert.equal("split" in checked, false, JSON.stringify(split));
        assert.deepEqual(checked, single);
    }
    const unfocused = checkedSplit({ ...state("c", "a", "b", "c"), split: { top: "a", bottom: "b", ratio: 0.5 } });
    assert.equal("split" in unfocused, false);
});

test("a pane tab given a new session keeps its view", () => {
    const split = { top: "a", bottom: "b", ratio: 0.4 };
    assert.deepEqual(replaceSplitId(split, "b", "b2"), { top: "a", bottom: "b2", ratio: 0.4 });
    assert.equal(replaceSplitId(undefined, "b", "b2"), undefined);
});

test("the divider moves by key within its bounds", () => {
    assert.equal(ratioForKey(0.5, "ArrowUp"), 0.45);
    assert.equal(ratioForKey(0.5, "ArrowDown"), 0.55);
    assert.equal(ratioForKey(0.5, "PageDown"), 0.7);
    assert.equal(ratioForKey(0.5, "Home"), MIN_SPLIT_RATIO);
    assert.equal(ratioForKey(0.5, "End"), MAX_SPLIT_RATIO);
    assert.equal(ratioForKey(MIN_SPLIT_RATIO, "ArrowUp"), MIN_SPLIT_RATIO);
    assert.equal(ratioForKey(0.5, "a"), null);
    assert.equal(clampRatio(Number.NaN), DEFAULT_SPLIT_RATIO);
});

test("each view's resize goes to its own session, even while the other's is in flight", async () => {
    const sent = [];
    const pending = [];
    const send = (target) => {
        sent.push(target);
        return new Promise((resolve) => pending.push(resolve));
    };
    const top = createResizeSender(send);
    const bottom = createResizeSender(send);
    top({ tty: "a", cols: 40, rows: 10 });
    bottom({ tty: "b", cols: 40, rows: 12 });
    top({ tty: "a", cols: 40, rows: 11 });
    assert.deepEqual(sent, [{ tty: "a", cols: 40, rows: 10 }, { tty: "b", cols: 40, rows: 12 }]);
    pending.shift()();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(sent.at(-1), { tty: "a", cols: 40, rows: 11 }, "the newest top size follows");
    assert.equal(sent.filter((s) => s.tty === "b").length, 1);
});

test("two attached views send each one's typing only to its own session", async (t) => {
    const originalWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = { OPEN: 1 };
    t.after(() => { globalThis.WebSocket = originalWebSocket; });
    const decoder = new TextDecoder();
    const view = () => {
        const socket = new EventTarget();
        socket.readyState = 1;
        const sent = [];
        socket.send = (data) => sent.push(decoder.decode(data));
        const terminal = new Terminal();
        const attachment = attachPtySocket(terminal, socket);
        t.after(() => { attachment.dispose(); terminal.dispose(); });
        const receive = (data) => socket.dispatchEvent(new MessageEvent("message", { data: new TextEncoder().encode(data).buffer }));
        return { socket, sent, terminal, attachment, receive };
    };
    const top = view();
    const bottom = view();
    top.receive("top output");
    bottom.receive("bottom output");
    await write(top.terminal, "");
    await write(bottom.terminal, "");

    top.terminal.input("ls\r");
    bottom.terminal.input("y");
    assert.deepEqual(top.sent, ["ls\r"]);
    assert.deepEqual(bottom.sent, ["y"]);

    // Send tab and Teach agent deliver through the focused view's attachment.
    assert.equal(bottom.attachment.sendInput("pasted"), true);
    assert.deepEqual(bottom.sent, ["y", "pasted"]);
    assert.deepEqual(top.sent, ["ls\r"]);

    // Both keep rendering whichever is focused.
    top.receive(" more");
    bottom.receive(" more");
    await write(top.terminal, "");
    await write(bottom.terminal, "");
    assert.equal(top.terminal.buffer.active.getLine(0).translateToString(true), "top output more");
    assert.equal(bottom.terminal.buffer.active.getLine(0).translateToString(true), "bottom output more");

    // Ending the split detaches one view; the other still takes input.
    bottom.attachment.dispose();
    bottom.terminal.input("lost");
    top.terminal.input("kept");
    assert.deepEqual(bottom.sent, ["y", "pasted"]);
    assert.deepEqual(top.sent, ["ls\r", "kept"]);
});

test("the split button's paint cache is declared before the side panel first paints it", () => {
    // main() is not run in these tests; a paint before the declaration
    // throws a ReferenceError and stops the side panel starting.
    const source = readFileSync(new URL("../entrypoints/shared/terminal.ts", import.meta.url), "utf8");
    const declared = source.indexOf("let paintedSplit");
    const firstPaint = source.indexOf("paintSplitButton();");
    assert.ok(declared >= 0 && firstPaint >= 0);
    assert.ok(declared < firstPaint);
});
