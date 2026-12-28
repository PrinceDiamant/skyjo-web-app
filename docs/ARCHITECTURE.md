# Architektur & Technischer Aufbau

## 1. Dual-Mode-Ausführung (Singleplayer vs. Multiplayer)

Die gesamte Spiellogik (`public/js/engine.js`) und Bot-KI (`public/js/bot.js`, `public/js/skill-curriculum.js`) sind als reine ES-Module ohne Browser- oder Node-Abhängigkeiten geschrieben und laufen **identisch auf beiden Seiten**:

| Modus | Ausführungsort | Persistenz / Zustand | Anti-Cheat |
|---|---|---|---|
| **Singleplayer** | 100 % Client-Side im Browser (funktioniert komplett offline) | `localStorage` (`skyjo_sp_stats_v1`, `skyjo_sp_adaptive_skill_v1`, `skyjo_saved_sp_game_v1`, `skyjo_sp_config_v2`) | Nicht nötig (lokal); Bots erhalten trotzdem fair sanitisierten Zustand |
| **Multiplayer** | Authoritative auf Node.js-Server (`server.js`) über WebSockets (`/ws`) | In-Memory `sessions` & `rooms` Maps, Cookie `skyjo_sid` (`HttpOnly`, `SameSite=Lax`, 7 Tage) | Clients erhalten **ausschließlich** `sanitizeStateForPlayer()` — nie verdeckte Kartenwerte oder Deck-Reihenfolge |

---

## 2. Modul-Übersicht

### Backend
- **`server.js`:**
  - Express HTTP-Server für statische Dateien (`public/`) + REST-Endpunkte:
    - `GET /api/session` — erstellt/erneuert Session-Cookie und liefert ggf. aktiven `activeRoomCode`.
    - `POST /api/session/name` — speichert Spielername und synchronisiert ihn live in eine offene Lobby.
    - `POST /api/rooms` — legt neuen Raum mit 5-stelligem Code (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, ohne verwechselbare Zeichen wie `0/O/1/I`) und **0 vorbefüllten Bots** an.
    - `POST /api/rooms/:code/join` — tritt Lobby bei oder übernimmt eigenen Sitz nach Reload/Disconnect wieder (inkl. Rückübernahme vom Bot!).
    - `GET /api/health` — Healthcheck (`{ ok: true, rooms }`).
  - WebSocket-Server (`/ws?room=CODE`) mit 25s-Heartbeat, 30s-Reconnect-Grace-Period, automatischer Host-Migration, optionalem Zug-Timer (Default aus; `10–90s` pro ganzem Zug) und automatischem Schließen leerer Räume.

### Frontend (`public/`)
- **`js/engine.js`:** Deterministische Skyjo-Regelmaschine (`PHASES`: `SETUP_FLIP`, `CHOOSE_DRAW`, `PLACE_DISCARD`, `DECIDE_DRAWN`, `MUST_FLIP`, `ROUND_OVER`, `GAME_OVER`).
  - Offizielles 150-Karten-Deck (`-2`: 5×, `-1`: 10×, `0`: 15×, `1..12`: je 10×).
  - Offizielle Drilling-Ablage: erst die ersetzte Karte, dann die 3 abgeräumten Spaltenkarten auf den Ablagestapel.
  - Offizielle Verdopplungsregel: Beender verdoppelt **nur**, wenn seine Rundensumme **> 0** ist und mindestens ein anderer Spieler `≤` seine Rundensumme hat (negative/Null-Summen werden niemals verdoppelt).
  - Punktelimit konfigurierbar von **50 bis 200 Punkte** (Standard 100) oder **1–15 Runden**.
- **`js/bot.js`:** Reiner, deterministischer Entscheidungskern (`PROFI_V4_FULL` & `GODMODE_CONFIG`).
- **`js/skill-curriculum.js`:** Vom Profi-Kern entkoppeltes 5-Stufen-Taktik-Curriculum, empirische Bradley-Terry-Elo-Kurve (`600–1500`) und 2–8-Spieler Pairwise-Elo (`updatePairwiseElo`).
- **`js/card-anim.js`:** Nicht-blockierender 60-fps Animation-Overlay (`pointer-events: none`) für Flug-Übergänge, 3D-Kartenflips, goldene Drilling-Abräum-Animationen und den „Letzter Zug“-Flash. Gibt die maximale Animationsdauer zurück, damit der Banner-Wechsel exakt auf landende Karten wartet.
- **`js/app.js`:** 7-Screen-Router, Setup/Lobby/Table-Renderer, 5-Box-Raumcode-Eingabe, Speichern/Fortsetzen, gestylte In-App-Modals.
- **`js/qr.js`:** Zero-Dependency ISO/IEC-18004 QR-Code-Generator (Version 1–5, EC Level L, Byte-Mode) als Vektor-SVG für Lobby-Einladungslinks (`/?room=CODE`).
- **`js/audio.js`:** Offline Web-Audio-Synthesizer + Vibration (`navigator.vibrate`) ohne externe MP3-Dateien.
- **`js/stats.js`:** `localStorage`-Persistenz für Singleplayer-Statistiken, Elo-Rating (inkl. Migration von älterem `[0,1]`-Skill) und gespeicherte Partien.

---

## 3. PWA & Caching-Strategie

- **`public/sw.js` (`skyjo-pwa-v23`):**
  - Precacht alle App-Shell-Assets beim `install` mit `{ cache: 'no-cache' }` (umgeht veraltete Browser-HTTP-Caches).
  - Ignoriert `/api/*` und `/ws` strikt.
  - Navigation (`mode === 'navigate'`): **Network-First** mit Offline-Fallback auf `/index.html`.
  - Statische Assets: **Stale-While-Revalidate** mit `{ cache: 'no-cache' }`.
- **`server.js` HTTP-Header:**
  - `/sw.js`: `Cache-Control: no-cache, no-store, must-revalidate`.
  - `.js`, `.css`, `.html`, `.json`: `etag: true` + `Cache-Control: no-cache` (sofortige ETag-Revalidierung nach jedem Deploy, kein einstündiges Festhalten alter Bundles).
  - Icons/Bilder: `maxAge: '1h'`.
