// How the app is packaged. Run through "pnpm desktop:build"; see docs/desktop.md.
//
// Signing is switched on by the environment, never by this file:
//   macOS    CSC_LINK + CSC_KEY_PASSWORD (a Developer ID Application certificate), or CSC_NAME
//            for one already in the keychain. Notarisation follows when APPLE_API_KEY,
//            APPLE_API_KEY_ID and APPLE_API_ISSUER are set (or APPLE_ID,
//            APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID).
//   Windows  WIN_CSC_LINK + WIN_CSC_KEY_PASSWORD.
// Without them the build still works: on macOS it gets an ad-hoc signature, which runs on the
// computer that built it but is not something to hand out.

import { readFileSync } from "node:fs";

// The one place that says where updates come from: the GitHub repository whose Releases hold
// the installers. While it is empty, builds are made without an update feed and never update.
const feed = JSON.parse(readFileSync(new URL("./update-feed.json", import.meta.url), "utf8"));
const hasFeed = Boolean(feed.owner && feed.repo);
if (!hasFeed) console.warn("desktop/update-feed.json is empty: this build will not update itself.");

const env = process.env;
const macSigned = Boolean(env.CSC_LINK || env.CSC_NAME);
const canNotarise =
  Boolean(env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) ||
  Boolean(env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID);
if (process.platform === "darwin") {
  if (!macSigned) console.warn("No Developer ID given (CSC_LINK or CSC_NAME): signing ad-hoc, for this computer only.");
  else if (!canNotarise) console.warn("Signing without notarisation: other Macs will refuse to open this build.");
}

/** @type {import("electron-builder").Configuration} */
export default {
  appId: "app.rivid.desktop",
  productName: "Rivid",
  copyright: `Copyright © ${new Date().getFullYear()} Rivid`,
  directories: { output: "dist", buildResources: "build" },
  files: ["src/**/*", "package.json"],
  extraResources: [
    // The built game, world included. Outside the archive of the app's own code so it can be
    // read in pieces; on macOS the signature still covers every file of it.
    { from: "../client/dist", to: "client", filter: ["**/*", "!**/.DS_Store", "!**/*.map"] },
    // The bridge for the processor being packaged, staged by scripts/prepare.mjs.
    { from: "stage/bridge/${os}-${arch}", to: "bridge" },
  ],
  asar: true,
  npmRebuild: false,
  // The app is in English; the other languages of Electron's own texts are left out.
  electronLanguages: ["en", "en-US"],
  // Switch off the ways of making the app run other code than its own.
  electronFuses: {
    runAsNode: false,
    // The game keeps no cookies, and encrypting them would make macOS ask the rider for access
    // to the keychain (and hold up every connection until they answer).
    enableCookieEncryption: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  },

  mac: {
    category: "public.app-category.healthcare-fitness",
    icon: "build/icon.icns",
    // The .zip is what the updater downloads; the .dmg is what people do.
    target: ["dmg", "zip"],
    artifactName: "${productName}-${version}-mac-${arch}.${ext}",
    hardenedRuntime: true,
    gatekeeperAssess: false,
    ...(macSigned
      ? { entitlements: "build/entitlements.mac.plist", entitlementsInherit: "build/entitlements.mac.plist" }
      : {
          identity: "-",
          entitlements: "build/entitlements.mac.adhoc.plist",
          entitlementsInherit: "build/entitlements.mac.adhoc.plist",
        }),
    // Left alone when signing, electron-builder notarises if the APPLE_* variables are there.
    ...(macSigned && canNotarise ? {} : { notarize: false }),
    extendInfo: {
      // The bridge runs as a child of the app, so macOS shows the app's reasons, not the bridge's.
      NSBluetoothAlwaysUsageDescription: "Rivid connects to your smart trainer, power meter and heart-rate strap over Bluetooth.",
      NSBluetoothPeripheralUsageDescription: "Rivid connects to your smart trainer, power meter and heart-rate strap over Bluetooth.",
      NSMicrophoneUsageDescription: "Rivid uses the microphone so you can talk with the riders you are riding with.",
    },
  },
  dmg: { title: "${productName} ${version}" },

  win: {
    icon: "build/icon.ico",
    target: [{ target: "nsis", arch: ["x64"] }],
  },
  nsis: {
    // One click, for the current user only: no administrator rights, and updates install quietly.
    oneClick: true,
    perMachine: false,
    artifactName: "${productName}-Setup-${version}.${ext}",
  },

  // Only tells the app where to look for updates. Nothing is uploaded from here: the workflow
  // in .github/workflows/desktop-release.yml puts the files in a draft release.
  publish: hasFeed ? [{ provider: "github", owner: feed.owner, repo: feed.repo }] : null,
};
