import { useColorScheme } from 'react-native';

/**
 * A mini-app on the web (PLAN §2.8.13): `sandbox="allow-scripts"` without allow-same-origin gives
 * it an opaque origin (no cookies, no storage, no access to this app). The document is the
 * agent's wrapper: a script-free page whose policy allows no network and no frames, with the
 * mini-app framed inside it, so the mini-app can't navigate itself to send data out.
 */
export function AppFrame({ doc, height, title }: { doc: string; height: number; title: string }) {
  // The page's own light/dark follows the iframe's color-scheme, so it matches the app.
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return (
    <iframe
      title={title}
      srcDoc={doc}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      style={{
        width: '100%',
        height,
        border: 0,
        borderRadius: 22,
        background: 'transparent',
        colorScheme: scheme,
      }}
    />
  );
}
