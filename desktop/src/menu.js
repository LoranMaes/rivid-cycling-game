// The menu bar. On macOS it is always there; on Windows it hides until Alt is pressed.

import { app, Menu, shell } from "electron";

/**
 * @param {{ logDir: string, checkForUpdates: (() => void) | null, development: boolean }} options
 *   `checkForUpdates` is null in builds that do not update themselves.
 */
export function installMenu({ logDir, checkForUpdates, development }) {
  const isMac = process.platform === "darwin";
  const update = checkForUpdates ? [{ label: "Check for Updates…", click: () => checkForUpdates() }] : [];
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              ...update,
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : [{ label: "File", submenu: [{ role: "quit" }] }]),
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "togglefullscreen" },
        { type: "separator" },
        ...(development ? [{ role: "reload" }, { role: "forceReload" }] : []),
        { role: "toggleDevTools" },
      ],
    },
    ...(isMac ? [{ role: "windowMenu" }] : []),
    {
      role: "help",
      submenu: [...(isMac ? [] : update), { label: "Show Log Files", click: () => void shell.openPath(logDir) }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
