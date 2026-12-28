# AI-Agent Briefing: UI/UX-Regeln & bekannte Spieltisch-Fallen

Dieses Dokument schützt dich vor subtilen Bugs und Regressionen, die wir während der Entwicklung bereits gelöst haben.

---

## 1. Was auf dem Spieltisch HEILIG ist (niemals verschlechtern!)

- **Kompaktes `100dvh`-Layout ohne Scrollen:** Alle Gegner oben (`#opponents-strip`), Mitte (`#center-table`), eigenes komplettes 4×3-Feld unten (`#my-area`).
- **60-fps 3D-Flips & Flug-Animationen** (`public/js/card-anim.js`).
- **Kartenfarben** (`-2..12`), **`Offen` / `Gesamt`-Pills**, **unterstrichene `6` und `9`** (auf Hauptzahl, beiden Eckzahlen UND Gegner-Mini-Zellen!).
- **Gegner-Mini-Karten:** Zeigen im Gegner-Raster **nur** die große Zahl in der Mitte — niemals winzige Eckzahlen.

---

## 2. Konkrete Fallen & Fixes, die du kennen musst

### Falle 1: `setup_flip` vs. `flip_card` (`engine.js` ↔ `app.js`)
- In `PHASES.SETUP_FLIP` akzeptiert `applyAction()` **nur** `{ type: 'setup_flip', cellIndex }`.
- In `PHASES.MUST_FLIP` akzeptiert `applyAction()` **nur** `{ type: 'flip_card', cellIndex }`.
- Wenn man beides auf `'flip_card'` legt, schlägt das Startkarten-Aufdecken fehl! Immer sauber trennen (`canFlipSetup` → `'setup_flip'`, `canMustFlip` → `'flip_card'`).

### Falle 2: `SoundManager`-Methodennamen (`public/js/audio.js`)
Exakte verfügbare Methoden auf `sound`:
- `isEnabled()`, `toggle()` *(es gibt **kein** `setEnabled()`!)*
- `playTap()` *(es gibt **kein** `playDraw()`!)*
- `playFlip()`, `playSwap()`, `playTriple()`, `playYourTurn()`, `playRoundOver()` *(Runde gewonnen)*, `playWin()` *(Partie gewonnen)*, `playLose(isGameOver)`, `playFinalRound()`, `vibrate(pattern)`.

### Falle 3: Überlappung in der Stapel-Mitte (`#piles-stage` + `.table-action-row`)
- **Niemals** den Button `Abwerfen & aufdecken` oder Text-Tags wieder *in* `#drawn-spotlight` neben `Stapel` und `Ablage` schieben!
- `#drawn-spotlight` enthält **nur** die gezogene Karte selbst. `#btn-discard-drawn` liegt in der eigenen Zeile `.table-action-row` darunter.
- `.pile-card`, `.pile-card-mount .skyjo-card`, `.pile-card-mount .pile-empty-slot` und `.drawn-card-mount .skyjo-card` brauchen alle explizit `height: auto; max-width: none; aspect-ratio: 0.72;` — sonst weicht die Höhe von `Stapel` leicht von `Ablage` ab!

- `#my-area` bekommt nur die Resthöhe und berechnet die Kartengröße daraus (`cqh`). `.center-table` darf **nicht** schrumpfen, sonst überdeckt das eigene Feld wieder `Abwerfen & aufdecken`.
- `.opp-status-line` ist immer da (auch leer), damit der Tisch beim `BEENDET`-Badge nicht springt.
- `z-index`: `.card-anim-layer` 20 < `.turn-banner` 21 < `.final-round-flash` 120 < Modals 130.

### Falle 4: Mini-Zellen-Overflow & vorzeitiger Banner-Wechsel (`card-anim.js`)
- In `flyCard()` wird immer die **größere** Endpunkt-Größe als Basis-Box zentriert (`transform-origin: center center`) verwendet und herunter- bzw. heraufskaliert. **Niemals** zurück auf `transform-origin: top left` mit `scale > 3` umstellen — sonst explodiert die Karte aus kleinen Gegner-Zellen über den Spielernamen!
- Mini-Zellen werden über die Klasse `.mini-cell` erkannt (`captureRect().isMini`), nicht über die Breite: Auf dem Desktop sind sie bis 40px breit. Für sie rendert `renderBackMarkup(true)` ein `.card-back.compact-back` ohne `SKYJO`-Text.
- `animateGameTransition()` gibt `maxDurationMs` zurück. `renderGameTable()` in `app.js` nutzt das beim Zugwechsel `Gegner → Du`, um den Banner-Wechsel auf `"Du bist dran"` erst auszuführen, wenn die fliegende Gegner-Karte gelandet ist.

### Falle 5: Keine nativen Browser-Dialoge
- **Niemals** `window.confirm()`, `window.alert()` oder `window.prompt()` verwenden (zeigt in der PWA die Cloud-Run-URL). Immer die gestylten In-App-Modals (`#modal-leave`, `#modal-confirm`, `#modal-name`, `#modal-info`, `#modal-qr`) nutzen.

### Falle 6: Toasts & Scroll-Position
- `.toast` ist **unten** positioniert (`bottom: calc(20px + var(--safe-bottom))`, bzw. `84px` bei `body.has-sticky-footer`), damit Header-Icons oben niemals verdeckt werden.
- `setView()` setzt immer `window.scrollTo({ top: 0, left: 0, behavior: 'instant' })` und `.page-scroll.scrollTop = 0`.

### Falle 7: PWA-Caching bei Änderungen
- Der Service Worker (`public/sw.js`) nutzt `CACHE_NAME = 'skyjo-pwa-vNN'` + `{ cache: 'no-cache' }`, und `server.js` sendet `Cache-Control: no-cache` + `ETag` auf `.js/.css/.html/.json`.
- **Nach jeder Änderung an `public/`:** `CACHE_NAME` in `public/sw.js` um 1 erhöhen (und neue Dateien in `PRECACHE_ASSETS` eintragen!).
