import { View } from 'react-native';
import { WebView } from 'react-native-webview';

/**
 * A paper's reader on iOS and Android: the agent's own reader page (pdf.js), opened at a page.
 * It stays on the agent's pages: any other link the PDF holds isn't followed in here.
 */
export function PdfFrame({ url, title }: { url: string; title: string }) {
  const origin = new URL(url).origin;
  return (
    <View
      style={{ flex: 1, minHeight: 420, borderRadius: 18, overflow: 'hidden' }}
      accessibilityLabel={title}
    >
      <WebView
        source={{ uri: url }}
        onShouldStartLoadWithRequest={(req) => req.url.startsWith(origin)}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        allowFileAccess={false}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        textZoom={100}
        style={{ backgroundColor: 'transparent' }}
      />
    </View>
  );
}
