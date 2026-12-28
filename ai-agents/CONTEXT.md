# AI-Agent Briefing: Projekt-Kontext & Leitplanken

Dieses Dokument fasst den gesamten Stand, alle bewussten Entscheidungen und strikten Invarianten der **Skyjo Web App** zusammen, damit jeder AI Coding Agent sofort sicher und konsistent weiterarbeiten kann.

---

## 1. Produkt-Identität & strikte Nutzer-Präferenzen

- **Zweck:** Eigenständige, **mobile-first** Skyjo-PWA (Singleplayer offline + Multiplayer online per Raumcode).
- **Bewusst schlank:** **Keine zusätzlichen Modi** (kein `Pass & Play`, keine `Daily Challenge`, kein Paywall-/Pro-Konzept). Die beiden Modi heißen exakt **`Singleplayer`** und **`Multiplayer`** und sind auf dem Home-Screen **100 % gleichwertig** hervorgehoben.
- **Kein Cross-Linking:** Diese App verlinkt **nicht** auf den separaten *Skyjo Strategy Trainer* oder externe Repos.
- **Sprache der App:** Durchgehend natürliches, klares **Deutsch** — im Setup/Menü **ohne** Fachjargon (kein „Expectimax“ oder „Pairwise-Elo“ im Setup; solche Erklärungen gehören höchstens in ein optionales `ⓘ`-Modal).
- **Keine externen Frontend-Frameworks oder Build-Pipelines:** Reines HTML, Vanilla CSS und native ES-Module (`public/js/*.js`). Backend-Dependencies sind minimal (`express`, `ws`).

---

## 2. Verbundene Begleit-Projekte (nur zur Info — liegen NICHT in diesem Repo)

Dieses Repo enthält ausschließlich die normale Skyjo Web App. Im Gesamt-Ökosystem des Nutzers existieren außerdem:
1. **`Sciddie/skyjo-pro-bot` (Öffentliches Python-Repo):** 1:1-Port von `engine.js`, `bot.js` und `skill-curriculum.js` in Python (verifiziert auf 100,0 % Parität über 5.079/5.079 Entscheidungen). Wenn `engine.js`, `bot.js` oder `skill-curriculum.js` hier geändert werden, sollte der Nutzer darauf hingewiesen werden, dass das Python-Repo und ggf. der Trainer nachgezogen werden können.
2. **Skyjo Strategy Trainer (separate Cloud-Run-App):** Nutzt dieselben Kernmodule (`engine.js`, `bot.js`, `skill-curriculum.js`, `audio.js`, `card-anim.js`), ist aber bewusst komplett unverlinkt.

---

## 3. Wichtige Dateien & Zuständigkeiten

| Datei | Rolle | Wichtig beim Ändern |
|---|---|---|
| `server.js` | Express-Server + Authoritative WebSocket-Multiplayer | Anti-Cheat (`sanitizeStateForPlayer`), Cookie `skyjo_sid`, 30s-Reconnect, explizite `+ Bot`-Lobby, `Cache-Control: no-cache` auf JS/CSS/HTML |
| `public/js/engine.js` | Offizielle Skyjo-Regeln (client + server) | `targetPoints` 50..200 (Default 100), `setup_flip` vs. `flip_card`, positive-only Verdopplung |
| `public/js/bot.js` | Reiner `PROFI_V4_FULL` & `GODMODE_CONFIG` Kern | **Niemals** Noise/Degradation in `PROFI_V4_FULL` einbauen! |
| `public/js/skill-curriculum.js` | 5-Stufen-Curriculum, Bradley-Terry-Elo & Pairwise-Elo | Einziger Ort für Skill-Skalierung `600..1500`; `noise === 0` ab `~1085 Elo` |
| `public/js/card-anim.js` | 60-fps Flug- & 3D-Flip-Animationen | Gibt `durationMs` zurück; Center-zu-Center-Skalierung; `.compact-back` für Mini-Zellen |
| `public/js/app.js` | UI-Controller (7 Screens, SP, WS-MP, Modals, Save/Resume) | Null native `confirm()`/`alert()`; `setView()` scrollt auf `0`; synchronisierter Banner-Wechsel |
| `public/js/stats.js` | `localStorage` für Stats, Elo & gespeicherte SP-Partie | Rückwärtskompatible Migration für Legacy-Elo bewahren |
| `public/js/qr.js` | Pure-JS ISO/IEC-18004 QR-Code SVG-Generator | Zero-Dependency, V1–V5 EC Level L (bis 106 Bytes) |
| `public/js/audio.js` | Offline Web-Audio & Haptik | Exakte API-Namen beachten (`toggle()`, `playTap()`, `playFlip()`, `playSwap()`, …) |
| `public/sw.js` | PWA Service Worker (`skyjo-pwa-v23`) | Bei jeder Frontend-Änderung `CACHE_NAME` hochzählen! |
| `test/engine.test.js` | Automatisierte Regel-, Bot- & Elo-Tests | Muss nach jeder Engine-/Bot-/Curriculum-Änderung grün sein |

---

## 4. Standard-Workflow zum Entwickeln & Verifizieren

```bash
# 1. Abhängigkeiten installieren (Node >= 22)
npm install

# 2. Syntax-Checks (schnell)
node --check server.js
node --check public/js/app.js
node --check public/js/engine.js
node --check public/js/bot.js
node --check public/js/skill-curriculum.js
node --check public/js/card-anim.js
node --check public/js/stats.js
node --check public/js/qr.js

# 3. Vollständige Test-Suite (Regeln, Anti-Cheat, 80-Spiele-Bot-Hierarchie, Elo)
npm test

# 4. Lokal starten (z. B. für Browser-Checks)
PORT=8080 node server.js
```

**Pflicht vor Abschluss jeder UI-Änderung:**
- Prüfe sowohl Mobile (`390×844`) als auch Desktop (`1280×800`), Dark Mode **und** Light Mode.
- Zähle `CACHE_NAME` in `public/sw.js` hoch (z. B. `skyjo-pwa-v23` → `v24`) und prüfe `PRECACHE_ASSETS`, falls neue JS/CSS-Dateien dazukamen.
