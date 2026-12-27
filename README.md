# Skyjo Web App (Mobile-First PWA)

Eine moderne, **mobile-first** Skyjo-Web-App (installierbar als PWA auf Android & iOS) mit vollständigem **Offline-Singleplayer** (gegen empirisch optimierte Bots mit stufenlosem Elo-Curriculum) und **authoritative Online-Multiplayer** (2–8 Spieler per Raumcode & QR-Code).

---

## Highlights

- **Offizielle Skyjo-Regeln (150 Karten, `-2` bis `12`):** 2 Startkarten aufdecken, 3er-Spalten abräumen (inkl. korrekter Ablagestapel-Reihenfolge), Verdopplungsregel bei positiven Rundensummen (nie bei `≤ 0`), 2–8 Spieler, Spielende nach Punkten (**50–200 Punkte**, Presets `Schnell 50` / `Klassisch 100` / `Eigene`) oder Runden (`1–15`).
- **Singleplayer (100 % Client-Side & Offline-fähig):**
  - **5-Stufen-Taktik-Curriculum (`600 – 1500 Elo`):** Bots werden nicht durch simples Zufallsrauschen verschlechtert, sondern lernen echte Skyjo-Taktiken schrittweise (`Anfänger 650` → `Freizeit 1000` → `Taktiker 1250` → `Profi v4 1500`; ab `~1085 Elo` **0 % Rauschen**).
  - **👑 Godmode v3.1 (`1570 Elo`):** Deterministischer 3-Ply-Expectimax-Endboss mit exaktem Endspiel-Verdopplungs-Solver und exaktem Next-Player-Denial.
  - **Adaptives Chess.com-Pairwise-Elo (2–8 Spieler):** Passt sich nach jeder Partie fair an alle Bots am Tisch an.
  - **Speichern & Fortsetzen:** Laufende Partien lassen sich beim Verlassen lokal speichern und auf dem Home-Screen jederzeit fortsetzen.
- **Multiplayer (Authoritative Server-Side, Anti-Cheat):**
  - Räume mit **5-stelligem Raumcode** erstellen oder über 5 Zeichen-Boxen / `Einfügen` / **QR-Code** / Direkt-Link (`/?room=CODE`) beitreten.
  - **Explizite `+ Bot`-Lobby:** Keine vorbefüllten Bot-Slider; Host fügt Bots gezielt per `+ Bot hinzufügen` mit einheitlicher 5-Stufen-Skala hinzu. Start erst ab mind. 2 menschlichen Spielern.
  - **Cookie-Sessions & 30-Sekunden-Reconnect:** Browser-Reloads zerstören das Spiel nicht; nach 30 s übernimmt ein Bot den Platz, bei Rückkehr übernimmt der Spieler wieder nahtlos.
- **Spieltisch & PWA:**
  - Kompaktes 100-dvh-Layout ohne Scrollen (Gegner oben, eigenes 4×3-Feld unten), 60-fps Flug- & 3D-Flip-Animationen, synthetisierte Sounds & Haptik, Petrol-Filz Dark Mode & warmer Leinen-Light Mode.

---

## Schnellstart (Lokal)

Voraussetzung: **Node.js ≥ 22**

```bash
npm install
npm start
# Läuft unter http://localhost:8080
```

### Tests ausführen

```bash
npm test
```

Prüft Deck-Verteilung, Drilling-Abräumen, Verdopplungsregel, Anti-Cheat-Sanitizing, 80-Spiele-Bot-Hierarchie, Profi-v4-/Godmode-Invarianten und Pairwise-Elo.

---

## Projektstruktur

```text
skyjo-web-app/
├── server.js                  # Express + WebSocket Authoritative Multiplayer-Server
├── package.json               # Node-22-Projekt (Dependencies: express, ws)
├── public/
│   ├── index.html             # 7-Screen Mobile-First UI + gestylte In-App-Modals
│   ├── manifest.json          # PWA-Manifest (installierbar auf Handy)
│   ├── sw.js                  # Service Worker (Offline-PWA, no-cache Revalidierung)
│   ├── css/styles.css         # Petrol-Filz & Leinen-Light Design-System (Responsive)
│   ├── icons/                 # PWA-Icons (192, 512, 512-maskable)
│   └── js/
│       ├── engine.js          # Offizielle Skyjo-Spielregeln & Anti-Cheat-Sanitizing
│       ├── bot.js             # Reiner Profi v4 (1-Ply) & Godmode v3.1 (3-Ply) Kern
│       ├── skill-curriculum.js# 5-Stufen-Curriculum, Bradley-Terry-Elo-Kurve & Pairwise-Elo
│       ├── app.js             # UI-Controller, Screens, Singleplayer, WS-Client, Save/Resume
│       ├── card-anim.js       # 60-fps Flug-, 3D-Flip- & Drilling-Animationen
│       ├── audio.js           # Offline Web-Audio-Sounds & Haptik
│       ├── stats.js           # localStorage-Persistenz (Statistik, Elo, gespeicherte Partie)
│       └── qr.js              # Zero-Dependency ISO/IEC-18004 QR-Code SVG-Generator
├── test/
│   └── engine.test.js         # Automatisierte Regel-, Anti-Cheat- & Bot-Tests
├── docs/
│   ├── ARCHITECTURE.md        # Systemarchitektur, Spielzustand, Caching & Deployment
│   ├── BOT_AI_AND_ELO.md      # Bot-Algorithmen, Benchmarks & kalibriertes Elo-Curriculum
│   └── DESIGN_AND_UX.md       # Design-System, Screen-Flow & Spieltisch-Bugfixes
├── AGENTS.md                  # Einstiegspunkt für AI Coding Agents
└── ai-agents/                 # Strukturierte Arbeitsanweisungen & Kontext für AI Agents
```

---

## Weiterführende Dokumentation

- **Für Menschen:**
  - [Architektur & Betrieb](docs/ARCHITECTURE.md)
  - [Bot-KI, Benchmarks & Elo-Curriculum](docs/BOT_AI_AND_ELO.md)
  - [UI/UX-Design-System & Spieltisch](docs/DESIGN_AND_UX.md)
- **Für AI Coding Agents:**
  - Starte bei [AGENTS.md](AGENTS.md) und den Detail-Briefings unter [`ai-agents/`](ai-agents/).
