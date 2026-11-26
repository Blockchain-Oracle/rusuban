/**
 * The addresses the site links to (PLAN §8). The site is static: the live section polls the
 * owner's agent from the visitor's browser.
 */

/** The owner's agent, whose redacted live view the site shows. */
export const LIVE_AGENT_URL = 'https://rusuban-agent-b6w3x.sprites.app';
/** Where the site is served (install.sh and releases live here). */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rusuban.84.46.247.92.sslip.io';
/** The web app. */
export const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.rusuban.84.46.247.92.sslip.io';
/** Android: the current EAS build's APK. */
export const APK_URL =
  'https://expo.dev/artifacts/eas/nlOJrYs5YtlhDDshHuzKai6qkO-EAWjlD7S0_aFyL08.apk';
/** iPhone: the public TestFlight link, once Apple's beta review passes (null until then). */
export const TESTFLIGHT_URL: string | null = null;
export const INSTALL_COMMAND = `curl -fsSL ${SITE_URL}/install.sh | sh`;
export const POLL_MS = 20_000;
