// Runs once the app is packed for Windows. Lists its files for installer.nsh, so that uninstalling
// takes away those and nothing else.
import { readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// The installer adds these itself.
const ADDED = ['resources\\app-update.yml', 'resources\\elevate.exe', 'uninstallerIcon.ico'];

export default async function listFiles({ appOutDir, packager, electronPlatformName }) {
  if (electronPlatformName !== 'win32') return;
  const files = new Set(ADDED);
  const folders = [];
  for (const entry of readdirSync(appOutDir, { recursive: true, withFileTypes: true })) {
    const name = path.relative(appOutDir, path.join(entry.parentPath, entry.name)).replaceAll('/', '\\');
    if (entry.isDirectory()) folders.push(name); else files.add(name);
  }
  const quote = (name) => `"\${FOLDER}\\${name.replaceAll('$', '$$$$')}"`;
  folders.sort((a, b) => b.length - a.length); // the innermost first
  writeFileSync(path.join(packager.info.buildResourcesDir, 'app-files.nsh'), `; Made by list-files.mjs
!macro RemoveAppFiles FOLDER
${[...files].map((name) => `  Delete ${quote(name)}`).join('\n')}
  Delete "\${FOLDER}\\\${UNINSTALL_FILENAME}"
${folders.map((name) => `  RMDir ${quote(name)}`).join('\n')}
  RMDir "\${FOLDER}"
!macroend
`);
}
