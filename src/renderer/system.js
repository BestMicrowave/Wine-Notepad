// What the window does or says differently on Windows, a Mac and Linux.
const platform = globalThis.window?.api?.platform;

export const WINDOWS = platform === 'win32';
export const MAC = platform === 'darwin';
export const SYSTEM = WINDOWS ? 'Windows' : MAC ? 'macOS' : 'Linux';
export const TRASH = WINDOWS ? 'Recycle Bin' : 'Trash';
export const SHOW_FILE = `Show in ${WINDOWS ? 'File Explorer' : MAC ? 'Finder' : 'file manager'}`;

// Names the system refuses, or that its own programs can't show.
const BAD_NAME = WINDOWS ? /[<>:"/\\|?*\x00-\x1f]|[. ]$/ : MAC ? /[/:\x00]|^\.\.?$/ : /[/\x00]|^\.\.?$/;
export const badName = (name) => BAD_NAME.test(name);
