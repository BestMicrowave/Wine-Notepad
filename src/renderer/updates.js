// The bar that offers a new version, and the "Check for updates" command.
import { $, ask, el, say } from './ui.js';
import { APP_NAME } from './defaults.js';

const api = window.api;

function bar(text, ...buttons) {
  $('update').hidden = !text;
  $('update').replaceChildren(el('span', { role: 'status' }, text), ...buttons.map(([label, run]) => el('button', { class: 'btn', onclick: run }, label)));
}
const later = ['Later', () => bar('')];

function draw({ state, version, percent, byHand }) {
  if (state === 'available' && byHand) bar(`${APP_NAME} ${version} is available. Download it and put it in place of this one.`, ['Download', () => { api.installUpdate(); bar(''); }], later);
  else if (state === 'available') bar(`${APP_NAME} ${version} is available.`, ['Update now', api.installUpdate], later);
  else if (state === 'downloading') bar(`Downloading ${APP_NAME} ${version}, ${percent}% done. You can keep working.`);
  else if (state === 'restarting') bar('Restarting to finish the update. Your tabs will come back.');
  else if (state === 'broken') bar(`${APP_NAME} ${version} couldn't be installed. Your work is safe. Check your internet connection and try again.`, ['Try again', api.installUpdate], later);
}

export function initUpdates() { api.onUpdate(draw); }

export async function checkForUpdates(version) {
  say('Checking for updates…');
  const update = await api.checkUpdate();
  say('');
  if (update.state === 'available') draw(update);
  else if (update.state === 'current') ask({ title: `${APP_NAME} is up to date`, text: `You have version ${version}, the newest one.` });
  else if (update.state === 'unsupported') ask({ title: 'This copy can\'t update itself', text: 'Updates work when the app was installed with its installer.' });
  else if (update.state !== 'busy') ask({ title: 'Couldn\'t check for updates', text: 'GitHub couldn\'t be reached. Check your internet connection and try again.' });
}
