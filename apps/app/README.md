# Rusuban app

The Rusuban app for the web, iPhone and Android, from one Expo code base (SDK 58, Expo Router).
It pairs with your own Rusuban agent with a six-digit code and talks only to it.

```bash
pnpm --filter @rusuban/app web          # local web app at http://localhost:8081
pnpm --filter @rusuban/app export:web   # static single-page export to dist/
```

Builds and over-the-air updates go through EAS (`eas.json`: development, preview with an APK,
production). How every screen works is in the docs: https://rusuban.84.46.247.92.sslip.io/docs/the-app
