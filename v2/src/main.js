/** Boot: build the shell and views, then take the sector from the vault if there is one, or generate it. */
import { $, h, toast, settings } from './app/core.js';
import { app, newSector } from './app/state.js';
import { initShell, setVaultLight } from './ui/shell.js';
import { initNavigator } from './ui/navigator.js';
import { initSectorView, loadVault } from './ui/sector-view.js';
import { initWorldView } from './ui/world-view.js';
import { initSettlementView } from './ui/settlement-view.js';
import { initMarketsView } from './ui/markets-view.js';
import { initDossierView } from './ui/dossier-view.js';
import { registerCommand } from './ui/palette.js';
import { simulateWorld } from './app/state.js';
import { toggleScanlines, toggleMotion, cycleTheme } from './ui/shell.js';

async function boot() {
  // a sector first, so every view has something to show while the vault is read
  newSector('perilous');
  initShell();
  initNavigator();
  initSectorView();
  initWorldView();
  initSettlementView();
  initMarketsView();
  initDossierView();
  registerCommand({ title: 'Simulate world', desc: 'run the planet simulation', kind: 'action', run: () => simulateWorld() });
  registerCommand({ title: 'Generate sector', desc: 'a new random sector', kind: 'action', run: () => { newSector(Math.random().toString(36).slice(2, 8)); toast('Generated a new sector'); } });
  registerCommand({ title: 'Cycle theme', desc: 'slate amber green ice parchment', kind: 'action', run: cycleTheme });
  registerCommand({ title: 'Toggle scanlines', desc: 'crt phosphor', kind: 'action', run: toggleScanlines });
  registerCommand({ title: 'Turn motion off or on', desc: 'reduce animation', kind: 'action', run: toggleMotion });
  registerCommand({ title: 'Reload from vault', desc: 'read the obsidian notes again', kind: 'action', run: () => loadVault(true) });
  // the vault replaces the generated sector when there is one
  const linked = await loadVault(false, true);
  if (!linked) setVaultLight(false);
  $('#statusText').textContent = linked ? `vault linked: ${app.sector.name}` : 'ready. press K for commands.';
  window.__app = app;
}

boot().catch((e) => { console.error(e); document.body.prepend(h('pre', { style: { color: '#f66', padding: '16px', whiteSpace: 'pre-wrap' } }, `Worldmaker failed to start:\n${e.stack ?? e}`)); });
void settings;
