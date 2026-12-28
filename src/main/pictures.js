// Finds the file behind a picture in a Markdown document.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PICTURE = /\.(png|jpe?g|jfif|gif|webp|avif|bmp|svg|ico)$/i;

// src: what the document says. dir: the document's folder. root: the open folder, if it holds the document.
// Returns null for anything that isn't a picture this document may show.
export function picturePath(src, dir, root, p = path) {
  let name;
  try {
    name = /^file:/i.test(src) ? fileURLToPath(src, { windows: p.sep === '\\' }) : decodeURIComponent(src.replace(/[?#].*$/, ''));
  } catch { return null; }
  if (!PICTURE.test(name)) return null;
  // "/img/a.png" means the top of the project, as it does on GitHub.
  if (root && /^[\\/](?![\\/])/.test(name) && !/^file:/i.test(src)) name = p.join(root, name);
  if (!dir && !p.isAbsolute(name)) return null;
  const file = p.resolve(dir || p.parse(name).root, name);
  // Reaching for another computer would hand it this user's Windows sign-in,
  // so a network picture has to be on the same share as its document.
  const share = (f) => p.parse(f).root.toLowerCase();
  if (file.startsWith('\\\\') && (!dir || share(file) !== share(p.resolve(dir)))) return null;
  return file;
}
