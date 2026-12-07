/** Use the terminal's effective palette for extension surfaces and native form controls. */
export function applyInterfaceTheme(background?: string, foreground?: string) {
    if (!background || !foreground) return;
    const root = document.documentElement;
    root.style.setProperty("--theme-bg", background);
    root.style.setProperty("--theme-fg", foreground);

    // The bundled themes use six-digit hex colors. Light text on a darker
    // background calls for dark native controls, regardless of the OS setting.
    function brightness(hex: string) {
        const rgb = Number.parseInt(hex.slice(1), 16);
        return 0.2126 * (rgb >> 16) + 0.7152 * ((rgb >> 8) & 255) + 0.0722 * (rgb & 255);
    }
    root.style.colorScheme = brightness(background) < brightness(foreground) ? "dark" : "light";
}
