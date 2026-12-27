# AGENTS.md — Einstiegspunkt für AI Coding Agents

Dieses Repository enthält die eigenständige **Skyjo Mobile-First Web-App (PWA)** (`Singleplayer + Authoritative Multiplayer`).

Bevor du Code änderst, lies bitte die strukturierten Kontext-Dokumente im Ordner [`ai-agents/`](ai-agents/):

1. **[`ai-agents/CONTEXT.md`](ai-agents/CONTEXT.md)** — Gesamtüberblick, Architektur-Invarianten, Produkt-Leitplanken, lokale Befehle und Begleit-Projekte.
2. **[`ai-agents/BOT_ALGORITHM_DECISIONS.md`](ai-agents/BOT_ALGORITHM_DECISIONS.md)** — Warum `Profi v4`, `Godmode v3.1` (3-Ply) und das `5-Stufen-Curriculum` exakt so gebaut sind, welche Ideen empirisch verworfen wurden (kein 4-Ply/5-Ply, kein Card Counting!) und welche Trennungs-Regeln zwingend gelten.
3. **[`ai-agents/UI_UX_AND_TABLE_GOTCHAS.md`](ai-agents/UI_UX_AND_TABLE_GOTCHAS.md)** — Design-System, unantastbare Spieltisch-Features, bekannte Fallen (`setup_flip` vs. `flip_card`, `SoundManager`-API, `card-anim.js` Center-Scaling, PWA-Caching).
4. **[`ai-agents/MULTIPLAYER_AND_DEPLOYMENT.md`](ai-agents/MULTIPLAYER_AND_DEPLOYMENT.md)** — Multiplayer-Server-Verhalten, Cookie-Rejoin, explizite `+ Bot`-Lobby und exaktes Cloud-Run-Starter-Tier-Deployment.

## Goldene Kurzregeln

- **Keine Frameworks / kein Build-Step:** Reines ES-Module-JS, HTML und Vanilla CSS — Zero-Dependency im Frontend, nur `express` + `ws` im Backend.
- **Reinen `PROFI_V4_FULL`-Kern sauber halten:** Niemals Skill-Verschlechterung direkt in `PROFI_V4_FULL` vermischen; alle stufenlosen Anpassungen gehören strikt in `public/js/skill-curriculum.js`.
- **Service Worker & Tests nie vergessen:** Bei jeder Frontend-Änderung `CACHE_NAME` in `public/sw.js` hochzählen und `npm test` + Syntaxchecks (`node --check`) ausführen.
- **Spieltisch-Erlebnis bewahren:** Kompaktes 100-dvh-Layout ohne Scrollen, 3D-Flips, Flug-Animationen, Kartenfarben und unterstrichene `6`/`9`-Zahlen niemals abschwächen.
