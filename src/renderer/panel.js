// The panel at the bottom, with the list of problems and the output of programs.
import { $ } from './ui.js';

const TABS = { problems: 'problems', output: 'output-box' };
let app; // { focusEditor, changed, settings, save }
let shown = 'problems';

export function initPanel(options) {
  app = options;
  for (const name of Object.keys(TABS)) $(`tab-${name}`).onclick = () => showPanel(name);
  $('panel-close').onclick = () => hidePanel();
  $('panel').addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePanel(); });
  const height = (px) => { app.settings.panelHeight = Math.max(110, Math.min(px, innerHeight - 200)); draw(); };
  const draw = () => document.documentElement.style.setProperty('--panel-height', `${app.settings.panelHeight}px`);
  draw();
  $('panel-resize').onpointerdown = (e) => {
    const bottom = $('main').getBoundingClientRect().bottom;
    e.target.setPointerCapture(e.pointerId);
    e.target.onpointermove = (m) => height(bottom - m.clientY);
    e.target.onpointerup = () => { e.target.onpointermove = null; app.save(); };
  };
}

export const panelShows = (name) => !$('panel').hidden && shown === name;

export function showPanel(name) {
  app.beforeShow();
  shown = name;
  $('panel').hidden = false;
  for (const [tab, box] of Object.entries(TABS)) {
    $(`tab-${tab}`).setAttribute('aria-selected', tab === name);
    $(box).hidden = tab !== name;
  }
  app.changed();
}

export function hidePanel({ focus = true } = {}) {
  if ($('panel').hidden) return;
  $('panel').hidden = true;
  app.changed();
  if (focus) app.focusEditor();
}
