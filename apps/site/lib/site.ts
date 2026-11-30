/**
 * The addresses the site links to. The site is static: the live section polls the
 * owner's agent from the visitor's browser.
 */

/** The owner's agent, whose redacted live view the site shows. */
export const LIVE_AGENT_URL = 'https://rusuban-agent-b6w3x.sprites.app';
/** Where the site is served (install.sh and releases live here). */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rusuban.xyz';
/** The web app. */
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.rusuban.xyz';
/** Android: the current EAS build's APK. */
export const APK_URL =
  'https://expo.dev/artifacts/eas/ribk9mlC-qemnI84kV4k8axrOL3wqwTlkNbFtwUsU9A.apk';
/** Mac (Apple silicon): the desktop app's disk image, shipped with the site by deploy-web. */
export const MAC_DMG_URL = `${SITE_URL}/releases/Rusuban-mac-arm64.dmg`;
/** iPhone: the public TestFlight link, once Apple's beta review passes (null until then). */
export const TESTFLIGHT_URL: string | null = null;
/** The code. */
export const GITHUB_URL = 'https://github.com/Blockchain-Oracle/rusuban';
export const INSTALL_COMMAND = `curl -fsSL ${SITE_URL}/install.sh | sh`;
export const POLL_MS = 20_000;
