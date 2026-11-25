import { View } from 'react-native';
import { WebView } from 'react-native-webview';

/**
 * A mini-app on iOS and Android (PLAN §2.8.13): the rendered document in a WebView that may not
 * navigate anywhere, open windows, or read files. Its own CSP blocks all network.
 */
const ALLOWED = new Set(['about:blank', 'about:srcdoc']);

export function AppFrame({ doc, height, title }: { doc: string; height: number; title: string }) {
  return (
    <View style={{ height, borderRadius: 22, overflow: 'hidden' }} accessibilityLabel={title}>
      <WebView
        source={{ html: doc, baseUrl: 'about:blank' }}
        originWhitelist={['about:*']}
        onShouldStartLoadWithRequest={(req) => ALLOWED.has(req.url)}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        incognito
        style={{ backgroundColor: 'transparent' }}
      />
    </View>
  );
}
