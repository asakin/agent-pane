#!/usr/bin/env deno run -A
// Import only the named terminal palettes, directly from their MIT-licensed authors.
const tomorrow = "https://raw.githubusercontent.com/chriskempson/tomorrow-theme/ccf6666d888198d341b26b3a99d0bc96500ad503";
const catppuccin = "https://raw.githubusercontent.com/catppuccin/windows-terminal/4d8bb2f00fb86927a98dd3502cdec74a76d25d7b";
const dracula = "https://raw.githubusercontent.com/dracula/windows-terminal/06f63714a0477a7b5c12cf0aa94ecf92d78f32ca";
const gruvbox = "https://raw.githubusercontent.com/gruvbox-community/gruvbox/180ad85971343df68be3422a5630fa84e45a9ab2";
const themeDir = new URL("../internal/cmd/themes/", import.meta.url);
const licenseDir = new URL("../extension/public/licenses/", import.meta.url);
const ansi = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const colors = [...ansi, ...ansi.map(key => "bright" + key[0].toUpperCase() + key.slice(1))];

async function download(url: string) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status}: ${url}`);
    return response.text();
}

const themes = new Map<string, Record<string, string>>();
for (const name of ["Tomorrow", "Tomorrow Night"]) {
    const text = await download(`${tomorrow}/Xdefaults/${encodeURIComponent(name)}`);
    const fields = Object.fromEntries(Array.from(text.matchAll(/^\*(\w+):\s*(#[\da-f]{6})/gmi), m => [m[1], m[2]]));
    themes.set(name, {
        background: fields.background, foreground: fields.foreground, cursor: fields.cursorColor,
        ...Object.fromEntries(colors.map((key, i) => [key, fields["color" + i]])),
    });
}
const windowsPalettes = ["frappe", "macchiato", "mocha", "latte"].map(name => `${catppuccin}/${name}.json`);
for (const url of [...windowsPalettes, dracula + "/dracula.json"]) {
    const source = JSON.parse(await download(url));
    themes.set(source.name, {
        background: source.background, foreground: source.foreground, cursor: source.cursorColor,
        selectionBackground: source.selectionBackground,
        ...Object.fromEntries(colors.map(key => [key, source[key.replace(/magenta/i, m => m === "Magenta" ? "Purple" : "purple")]])),
    });
}
// Use the standard contrast and terminal ANSI mappings from colors/gruvbox.vim.
const vim = await download(gruvbox + "/colors/gruvbox.vim");
const fields = Object.fromEntries(Array.from(vim.matchAll(/^call s:Color\('([\w]+)',\s*\['(#[0-9a-f]{6})'/gm), m => [m[1], m[2]]));
for (const dark of [true, false]) {
    const bg = dark ? "dark" : "light";
    const fg = dark ? "light" : "dark";
    const bright = dark ? "bright" : "faded";
    const hues = ["red", "green", "yellow", "blue", "purple", "aqua"];
    const keys = [bg + "0", ...hues.map(h => "neutral_" + h), fg + "4",
        dark ? "gray_245" : "gray_244", ...hues.map(h => bright + "_" + h), fg + "1"];
    themes.set(dark ? "GruvboxDark" : "GruvboxLight", {
        background: fields[bg + "0"], foreground: fields[fg + "1"], cursor: fields[fg + "1"],
        ...Object.fromEntries(colors.map((key, i) => [key, fields[keys[i]]])),
    });
}
for (const [name, palette] of themes) {
    if (!Object.values(palette).every(color => /^#[0-9a-f]{6}$/i.test(color))) throw new Error("Invalid palette: " + name);
}
for (const [file, url] of [["tomorrow-theme", tomorrow + "/LICENSE.md"], ["catppuccin", catppuccin + "/LICENSE"], ["dracula", dracula + "/LICENSE"], ["gruvbox", gruvbox + "/LICENSE.md"]]) {
    await Deno.writeTextFile(new URL(file + ".txt", licenseDir), await download(url));
}
for (const [name, palette] of themes) {
    await Deno.writeTextFile(new URL(name + ".json", themeDir), JSON.stringify(palette, null, 4) + "\n");
}
for await (const entry of Deno.readDir(themeDir)) {
    if (entry.name.endsWith(".json") && !themes.has(entry.name.slice(0, -5))) await Deno.remove(new URL(encodeURIComponent(entry.name), themeDir));
}
