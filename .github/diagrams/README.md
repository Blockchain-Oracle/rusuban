# Diagrams and banner

The Mermaid sources here render to `.github/assets/diagrams/<name>-light.png` and `-dark.png` (used by the README) and to `apps/site/public/diagrams/` (used by the docs). The theme files take their colours from the brand tokens in `packages/brand`.

```bash
for t in light dark; do
  for f in .github/diagrams/*.mmd; do
    n=$(basename "$f" .mmd)
    bg=$([ $t = light ] && echo '#F8F8F8' || echo '#0E0E0F')
    npx -y @mermaid-js/mermaid-cli -i "$f" -o ".github/assets/diagrams/$n-$t.png" \
      -c ".github/diagrams/mermaid-$t.json" -C .github/diagrams/font.css -b "$bg" -s 2
  done
done
cp .github/assets/diagrams/*.png apps/site/public/diagrams/
```

If Mermaid CLI can't find a browser, pass `-p` with a Puppeteer config whose `executablePath` points to a local Chrome.

The README banner and demo cover are SVGs in `.github/assets/` that embed real captures from `.github/assets/captures/`. Render them at their own size:

```bash
A=.github/assets
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node scripts/render-svg.mjs \
  "$PWD/$A/banner-light.svg,$PWD/$A/banner-light.png,2560,1280" \
  "$PWD/$A/banner-dark.svg,$PWD/$A/banner-dark.png,2560,1280" \
  "$PWD/$A/demo-cover.svg,$PWD/$A/demo-cover.png,1920,1080"
```
