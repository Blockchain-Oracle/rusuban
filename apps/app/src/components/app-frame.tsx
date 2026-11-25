import { View } from 'react-native';
import { WebView } from 'react-native-webview';

/**
 * A mini-app on iOS and Android (PLAN §2.8.13). The document is the agent's wrapper: a
 * script-free page whose policy allows no frames, with the mini-app framed inside it, so the
 * mini-app can't navigate itself anywhere (Codex S08 #2). The WebView also refuses every
 * navigation of its own except the wrapper and the framed page: `originWhitelist` lets every URL
 * reach the check below, because URLs it doesn't list are handed to the system browser before the
 * check runs (Codex S08 #3).
 */
const ALLOWED = new Set(['about:blank', 'about:srcdoc']);

export function AppFrame({ doc, height, title }: { doc: string; height: number; title: string }) {
  return (
    <View style={{ height, borderRadius: 22, overflow: 'hidden' }} accessibilityLabel={title}>
      <WebView
        source={{ html: doc, baseUrl: 'about:blank' }}
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={(req) => ALLOWED.has(req.url)}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        incognito
        style={{ backgroundColor: 'transparent' }}
      />
    </View>
  );
}
