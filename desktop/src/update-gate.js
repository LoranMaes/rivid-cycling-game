// Decides whether this build may update itself. Kept apart from Electron so it can be tested.

/**
 * Updates run only in a packaged, signed build that was given a feed when it was built.
 *
 * - Not packaged: a checkout updates through git.
 * - No feed: desktop/update-feed.json was empty at build time, so there is nowhere to look.
 * - Not signed: macOS refuses to install an update into an app without a Developer ID signature,
 *   and on Windows an unsigned download could not be told from a forged one.
 *
 * @param {{ packaged: boolean, feedConfigured: boolean, signed: boolean, platform: string }} facts
 * @returns {string | null} Why updates are off, or null when they may run.
 */
export function whyUpdatesAreOff({ packaged, feedConfigured, signed, platform }) {
  if (!packaged) return "this is not a packaged build";
  if (platform !== "darwin" && platform !== "win32") return "updates are only set up for macOS and Windows";
  if (!feedConfigured) return "no update feed was configured when this build was made (desktop/update-feed.json)";
  if (!signed) return "this build is not signed";
  return null;
}

/**
 * Reads the output of `codesign -dv --verbose=2 <app>`: true for a Developer ID signature.
 * An ad-hoc signature, which every unsigned build on Apple Silicon carries, has no team.
 */
export function isDeveloperIdSigned(codesignOutput) {
  const team = /^TeamIdentifier=(.+)$/m.exec(codesignOutput)?.[1]?.trim();
  return Boolean(team) && team !== "not set" && /^Authority=Developer ID Application:/m.test(codesignOutput);
}
