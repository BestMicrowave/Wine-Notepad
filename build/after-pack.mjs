// Runs once the app is packed for Windows. Leaves out what it never uses, and lists its files for the uninstaller.
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Parts of Electron for 3D graphics on web pages, which the app doesn't have.
const UNUSED = ['dxcompiler.dll', 'dxil.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll'];

export default function afterPack({ appOutDir, packager, electronPlatformName }) {
  if (electronPlatformName !== 'win32') return;
  for (const name of UNUSED) rmSync(path.join(appOutDir, name), { force: true });
  listFiles(appOutDir, path.join(packager.info.buildResourcesDir, 'app-files.nsh'));
}

// The installer adds these itself.
const ADDED = ['resources\\app-update.yml', 'resources\\elevate.exe', 'uninstallerIcon.ico'];
// What is left out or has another name now can still be there from an earlier version.
const KNOWN = [...ADDED, ...UNUSED, 'electron_wer.dll'];

// Writes the list that installer.nsh uses, so that uninstalling takes away these files and nothing else.
function listFiles(appOutDir, list) {
  const files = new Set(KNOWN);
  const folders = [];
  for (const entry of readdirSync(appOutDir, { recursive: true, withFileTypes: true })) {
    const name = path.relative(appOutDir, path.join(entry.parentPath, entry.name)).replaceAll('/', '\\');
    if (entry.isDirectory()) folders.push(name); else files.add(name);
  }
  const quote = (name) => `"\${FOLDER}\\${name.replaceAll('$', '$$$$')}"`;
  folders.sort((a, b) => b.length - a.length); // the innermost first
  writeFileSync(list, `; Made by after-pack.mjs
!macro RemoveAppFiles FOLDER
${[...files].map((name) => `  Delete ${quote(name)}`).join('\n')}
  !insertmacro DeleteHeld "\${FOLDER}\\\${UNINSTALL_FILENAME}"
${folders.map((name) => `  RMDir ${quote(name)}`).join('\n')}
  RMDir "\${FOLDER}"
!macroend
`);
}
