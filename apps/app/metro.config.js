const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

// Expo's config detects the pnpm workspace on its own (SDK 52+); NativeWind adds the CSS pipeline.
const config = getDefaultConfig(__dirname);
// Brand logos are SVG files rendered by expo-image (packages/brand/logos).
if (!config.resolver.assetExts.includes('svg')) config.resolver.assetExts.push('svg');
module.exports = withNativeWind(config, { input: './src/global.css', inlineRem: 16 });
