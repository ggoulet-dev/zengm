---
name: start-server
description: Comment démarrer le serveur de dev de ce projet (utilisé par /start).
---

- Commande : `SPORT=hockey pnpm run dev` (watch esbuild + serveur statique, `tools/watch/cli.ts`)
- Port de base : 3000 si libre (souvent pris par le backend Rails WelcomeSpaces) — sinon `get-port` choisit un port aléatoire : lire `http://localhost:NNNN` dans `.claude/dev-server.log`
- Répertoire : racine
- Prérequis : `pnpm install` si `node_modules` absent
- Fichiers non versionnés requis : aucun
- URL de test : celle du log (les ligues vivent dans l IndexedDB de l origine : port différent = ligues absentes)
- Readiness : le log affiche « build/gen/worker.js » ✔ et l URL localhost
