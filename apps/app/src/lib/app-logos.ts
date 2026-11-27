/**
 * Names and logo URLs of the apps this agent knows (connected ones, and catalogue rows on
 * screen), filled by lib/apps.ts. Only these get a remote logo: Composio's logo service answers
 * any unknown name with a generic picture, which would put a fake mark on a sender's company.
 */
export const APP_NAMES = new Map<string, string>();
export const APP_LOGOS = new Map<string, string>();

export function rememberApp(a: { slug: string; name: string; logo: string | null }): void {
  APP_NAMES.set(a.slug, a.name);
  if (a.logo) APP_LOGOS.set(a.slug, a.logo);
}
