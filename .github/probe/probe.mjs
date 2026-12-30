// Opens a document that lies beside planted DLLs, the way Explorer does, and lists those that were loaded.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const docs = 'C:\\probe\\docs';
const marks = 'C:\\probe\\marks';
const names = ['vulkan-1', 'vk_swiftshader', 'dxcompiler', 'dxil', 'd3dcompiler_47', 'libEGL', 'libGLESv2', 'ffmpeg', 'version', 'dbghelp', 'dwmapi', 'winmm', 'uxtheme', 'cryptbase', 'profapi', 'wtsapi32', 'propsys', 'cryptsp', 'secur32', 'msimg32', 'dxgi', 'd3d11', 'd3d12', 'd3d9', 'dcomp', 'hid', 'xinput1_4', 'mf', 'mfplat', 'mscms', 'dhcpcsvc', 'iphlpapi', 'winhttp', 'netapi32', 'userenv', 'oleacc', 'dwrite', 'nvapi64', 'atiadlxx', 'amdxc64', 'igdgmm64', 'nvcuda', 'mswsock', 'wpaxholder', 'control'];
mkdirSync(docs, { recursive: true });
execFileSync('gcc', ['-shared', '-static', '-O1', '-o', 'C:\\probe\\mark.dll', '.github/probe/mark.c'], { stdio: 'inherit' });
for (const n of names) copyFileSync('C:\\probe\\mark.dll', path.join(docs, `${n}.dll`));
const doc = path.join(docs, 'note.md');
writeFileSync(doc, '# Hello\n\n<svg width="50" height="50"><circle r="20"/></svg>\n');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function look(label, exe, args) {
  rmSync(marks, { recursive: true, force: true }); mkdirSync(marks, { recursive: true });
  const child = spawn(exe, args, { cwd: docs, stdio: 'ignore' });
  await wait(15000);
  const modules = spawnSync('powershell', ['-NoProfile', '-Command', "Get-Process | ForEach-Object { $p = $_; $p.Modules | Where-Object FileName -like 'C:\\probe\\docs*' | ForEach-Object { $p.ProcessName + ' ' + $_.ModuleName } }"], { encoding: 'utf8' }).stdout.trim();
  // A folder that a program works in can't be renamed.
  const running = child.exitCode === null;
  spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
  await wait(1500);
  console.log(`== ${label}: running=${running}`);
  for (const f of readdirSync(marks)) console.log(`   LOADED ${f}: ${readFileSync(path.join(marks, f), 'utf8').slice(0, 200)}`);
  console.log(`   modules: ${modules || 'none'}`);
}

await look('control, rundll32 in the folder', 'rundll32.exe', ['control.dll,go']);
const old = path.join(process.env.LOCALAPPDATA, 'Programs', 'Wine Notepad', 'Wine Notepad.exe');
const now = path.resolve('release/win-unpacked/Wine Notepad.exe');
for (const [label, exe] of [['published 0.2.0', old], ['fixed', now]]) {
  if (!existsSync(exe)) { console.log(`${label} is not at ${exe}`); continue; }
  for (const extra of [[], ['--use-angle=vulkan'], ['--use-webgpu-adapter=swiftshader', '--enable-unsafe-webgpu']]) {
    await look(`${label} ${extra.join(' ')}`, exe, [`--user-data-dir=C:\\probe\\user-${label.split(' ')[0]}-${extra.length}`, ...extra, doc]);
  }
}
