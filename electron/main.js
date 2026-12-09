const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');

// URL du serveur en ligne — surchargeable via la variable d'environnement ELECTRON_APP_URL
// (utile en développement), sinon pointe vers le serveur de production sur Render.
const APP_URL = process.env.ELECTRON_APP_URL || 'https://ziaida.onrender.com';

// Mise à jour automatique : les artefacts (latest.yml + installeur) sont déposés sur le
// même serveur, sous /desktop-updates/ (voir electron/package.json → build.publish et
// DEPLOY.md). Téléchargée en silence, la mise à jour s'installe au prochain redémarrage
// de l'app — jamais en pleine utilisation.
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.logger = console;
// Surchargeable via ELECTRON_UPDATE_URL pour tester un flux de mise à jour sans toucher
// à la production (ex. un dossier desktop-updates/ servi en local).
if (process.env.ELECTRON_UPDATE_URL) {
  autoUpdater.setFeedURL({ provider: 'generic', url: process.env.ELECTRON_UPDATE_URL });
}

function checkForUpdates() {
  if (!app.isPackaged) return; // pas de mise à jour en développement (npm start)
  autoUpdater.checkForUpdates().catch(err => console.error('Vérification de mise à jour échouée :', err.message));
}

Menu.setApplicationMenu(null); // aucune barre de menu/navigateur visible

let win;
let retryTimer = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  win.once('ready-to-show', () => win.show());

  // Bloque toute fenêtre popup non maîtrisée (ex. lien externe cliqué dans l'app).
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  loadApp();

  win.webContents.on('render-process-gone', () => {
    console.error('Render process gone, reloading…');
    loadApp();
  });
  win.on('unresponsive', () => {
    console.error('Window unresponsive, reloading…');
    win.reload();
  });
}

function loadApp() {
  win.loadFile(path.join(__dirname, 'splash.html'));
  win.loadURL(APP_URL).catch(scheduleRetry);
  win.webContents.once('did-fail-load', scheduleRetry);
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    if (win && !win.isDestroyed()) {
      win.loadFile(path.join(__dirname, 'splash.html'), { search: 'retry=1' });
      win.loadURL(APP_URL).catch(scheduleRetry);
    }
  }, 5000);
}

app.whenReady().then(() => {
  createWindow();
  checkForUpdates();
  setInterval(checkForUpdates, 4 * 60 * 60 * 1000); // toutes les 4h, au cas où l'app reste ouverte toute la journée
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
