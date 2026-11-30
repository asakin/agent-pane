import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';

function manifestVersion(): string {
    if (process.env.MANIFEST_VERSION) return process.env.MANIFEST_VERSION;
    let description = "";
    try {
        description = execFileSync("git", ["describe", "--tags", "--long", "--match", "v[0-9]*"], {
            cwd: import.meta.dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        // Source archives and shallow checkouts may lack release tags.
    }
    const tagged = /^v(\d+\.\d+\.\d+)-(\d+)-g[0-9a-f]+$/.exec(description);
    if (tagged) return tagged[2] === "0" ? tagged[1]! : `${tagged[1]}.${tagged[2]}`;
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    const release = /^## \[(\d+\.\d+\.\d+)\]/m.exec(changelog);
    if (!release) throw new Error("Set MANIFEST_VERSION when building without release history.");
    return release[1]!;
}

// See https://wxt.dev/api/config.html
export default defineConfig({
    outDir: "dist",
    hooks: {
        "build:publicAssets": (_wxt, files) => {
            files.push({
                absoluteSrc: fileURLToPath(new URL("../LICENSE", import.meta.url)),
                relativeDest: "LICENSE.txt",
            });
        },
    },
    zip: {
        artifactTemplate: "{{name}}-{{version}}-{{browser}}.zip",
    },
    manifest: ({ browser }) => ({
        key: browser == "chrome" ? "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlT6IZrhsX6Y4GNar3eVY7gDmH1mujxci6QeeaiFMvz4TrJ1VSCy4eCBC3XLBnmN4Evi//pgG8XeW9Ock4aZhLr/zQboQ8uuqv2V/MvHYRZqirghYnVIPZ8FaMiYIwCPpG/dB+PsYlpsxtb0vDEfa0RYt7uUAERBhOCIX/j47TdiuUpvARKZaoPSFZCUdgq7n4XcEv0sZtjhuXR2tD7rgqmZgu6FGlO4CvshdWcXHMmiZWssfYcHUGeJP/Zbcs0tqwk7LstT80zGtVSUu1ey7CQxKZTAaNZVglyye2rSECR52UzTIeHI92gZjsFl7tENs3Hs+lY3ReVJGhhF3ksTn0QIDAQAB" : undefined,
        name: "Agent Pane",
        description: "All your terminal coding agents, in a real terminal in Chrome's side panel.",
        version: manifestVersion(),
        // Page code runs only through scripting.executeScript after an
        // extension action, so there are no content_scripts and no
        // externally_connectable.
        action: { default_title: "Agent Pane" },
        permissions: [
            "nativeMessaging",
            "scripting",
            "sidePanel",
            "storage",
            "tabs"
        ],
        host_permissions: ["<all_urls>"],
        side_panel: {
            default_path: "sidepanel.html",
        },
        options_ui: {
            page: "options.html",
            open_in_tab: true,
        },
    })
});
