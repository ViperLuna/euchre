# Euchre

Browser Euchre: four players, two partnerships, bots or friends.

```bash
npm install
npm run dev     # local dev server
npm test        # engine + bot tests
npm run build   # type-check + production build into dist/
```

- `src/engine/` pure, JSON-serializable rules engine and bots.
- `src/ui/` table renderer; `src/app.ts` game flow; `src/sounds.ts` audio.
- Deploys to GitHub Pages from `main` via `.github/workflows/deploy.yml`.
- Design notes in `docs/`.
