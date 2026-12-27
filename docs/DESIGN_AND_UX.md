# UI/UX-Design-System & Spieltisch

## 1. Design-Philosophie & Farbsystem (`public/css/styles.css`)

- **Mobile-First, einhand- & daumenfreundlich:** Alle wichtigen Aktionen (besonders der Home-Screen und der komplette 100-dvh-Spieltisch) sind auf Smartphones (`390×844`) **ohne vertikales Scrollen** bedienbar. Mindesthöhe für Touch-Ziele: `44px+`.
- **Standard-Theme „Petrol-Filz“ (Dark):**
  - Grundfläche: `#0a2326` mit sanfter Radial-Vignette (`#143f45` → `#071b1e`) für eine ruhige Kartentisch-Atmosphäre statt kaltem Dashboard-Blau.
  - Flächen: `#113338` / `#174046` mit feinen Rändern (`rgba(255,255,255,0.09)`), maximal 1 klare Container-Ebene (kein Box-in-Box).
  - **Genau EINE Signalfarbe:** Warmes Amber (`#f5c136`, dunkle Schrift `#111e20`) exklusiv für Primary-CTAs, aktive Auswahlzustände und den eigenen Zug.
- **Überarbeiteter Light Mode („Warmes Leinen & Tannengrün“):**
  - Hintergrund `#f3f0e7`, weiße Karten `#ffffff`, tiefes Tannengrün `#112e31` für Text/Icons — hoher Kontrast auf jedem Button und jeder Icon-Leiste.
- **Offizielle Skyjo-Kartenfarben:**
  - `-2` / `-1`: Violett (`#4b3d7a`) · `0`: Hellblau (`#6cb8e6`) · `1–4`: Grün (`#6ab550`) · `5–8`: Gelb (`#f1ce47`) · `9–12`: Rot (`#dc4343`).
  - Kartenrückseite: Ikonisches SKYJO-Mosaik, farblich leicht beruhigt (~65 % Sättigung), damit offene Farbkarten klar hervorstechen.
  - Konsistente Unterstreichung bei **`6`** und **`9`** auf Hauptzahl, beiden Eckzahlen und Gegner-Mini-Zellen.

---

## 2. 7-Screen-Navigationsfluss (`public/index.html`)

1. **`view-home` (Startseite, ohne Scrollen):**
   - Header: links `Statistik`, rechts `Regeln`, `Ton`, `Theme`.
   - Bei Bedarf oben schlanke Resume-Streifen für **gespeicherte Singleplayer-Partie** oder **aktiven Multiplayer-Raum**.
   - Mitte: 5-Karten-Fächer (`-2 · 0 · 4 · 8 · 12`), Wortmarke `SKYJO`, klickbarer **Name-Chip** (`👤 Du ✎`) & Elo-Chip.
   - **Gleichwertige Haupt-CTAs:** `Singleplayer` und `Multiplayer` optisch 100 % gleichwertig hervorgehoben.
2. **`view-sp-setup` (Singleplayer-Setup):**
   - Spieleranzahl-Stepper (`2–8`), Spielende-Presets (`Schnell 50` · `Klassisch 100` · `Eigene` mit Steppern für `50–200 Pkt.` / `1–15 Runden`), Bot-Stärke (`Adaptiv` vs. `Feste Stufe` mit 4 Presets + `👑 Godmode`), zugeklappte `Feinjustierung` (stufenloser Elo-Slider & Einzel-Bots), Sticky-Footer `Partie starten`.
3. **`view-online` (Multiplayer):**
   - 5 einzelne Raumcode-Boxen (Auto-Weiter, Backspace, Link-Paste) + `Einfügen` + `Beitreten`, darunter `Neuen Raum erstellen`.
4. **`view-lobby` (Multiplayer-Lobby):**
   - Großer Raumcode oben (`Kopieren`, `Teilen`, **Vektor-QR-Code**), kompakte Spielerliste mit explizitem **`+ Bot hinzufügen`** (1-zeilige Bot-Einträge mit einheitlicher 5-Stufen-Auswahl + `×`), Regel-Presets, eingeklappte `Erweiterte Raumregeln` (`Zug-Timer` & `Disconnect-Bot`), Sticky-Footer `Spiel starten`.
5. **`view-game` (Spieltisch, 100 dvh):**
   - Alle Gegner oben (kompakte Mini-Grids ohne Eckzahlen), in der Mitte ein einziger kurzer Status-Text + 3-Slot-Bühne (`Stapel` · `Gezogene Karte` · `Ablage`) + eigene Aktions-Zeile für `Abwerfen & aufdecken`, unten das eigene 4×3-Feld.
6. **`view-stats` (Vollbild-Statistik):**
   - Zentraler, nicht-duplizierter Elo-Fortschrittsbalken + `ⓘ`-Info-Dialog, 2×3-Kennzahlen-Grid und ganz unten dezent abgesetzt `Statistik & Elo zurücksetzen`.
7. **`view-rules` (Illustrierte Kurzregeln):**
   - Karten-Farbskala (`-2..12`) + 7 nummerierte Schritte inkl. Mini-Spaltengrafik (`5 / 5 / 5`).

---

## 3. Responsive Breakpoints

- **Mobile (`≤ 639px`):** 1-spaltig, volle Breite mit `16px` Seitenabstand, Sticky-Footer-CTAs, `100dvh`-Spieltisch.
- **Tablet (`≥ 640px`):** Menüs/Setup/Statistik/Regeln zentriert (`max-width: 520–560px`), Spieltisch `max-width: 780px`, Modals vertikal zentriert.
- **Desktop (`≥ 960px`):** Lobby wechselt in ein ruhiges **2-Spalten-Grid** (`max-width: 860px`: links Code & Spieler, rechts Spielregeln); Spieltisch zentriert (`max-width: 860px`, Karten max. `96px`).

---

## 4. Gelöste Spieltisch- & UX-Bugs

- **Keine Überlappung in der Stapel-Mitte:** Gezogene Karte steht rahmenlos mittig; `Stapel` und `Ablage` skalieren sanft auf `0.88` mit identischen Dimensionen (`height: auto; aspect-ratio: 0.72`); `Abwerfen & aufdecken` liegt in einer dedizierten Zeile darunter.
- **Kein Mini-Zellen-Overflow bei Gegner-Animationen:** `card-anim.js` nutzt Center-zu-Center-Translation auf nativer Zielgröße + eigene `.compact-back`-Mini-Rückseite ohne `SKYJO`-Text.
- **Synchronisierter Banner-Wechsel:** `animateGameTransition()` gibt die reale Flugdauer zurück; bei Zugwechsel `Gegner → Du` wartet der Banner-Wechsel auf `"Du bist dran"` sauber bis zur Landung der Gegner-Karte.
- **Keine nativen `confirm()`-Dialoge:** Alle Bestätigungen (Partie verlassen inkl. `Speichern & beenden`, Statistik-Reset) nutzen gestylte In-App-Modals.
- **Toasts unten platziert:** Schweben über der Safe-Area (bzw. oberhalb von Sticky-Footern) und überdecken niemals Header-Icons.
- **Aufdecken-Fokus (`MUST_FLIP`):** Verdeckte Karten pulsieren in Amber (`.flip-target`), offene Karten treten leicht zurück (`.dimmed-card`).
- **Scroll-Reset:** Jeder `setView()`-Wechsel setzt `window.scrollTo(0, 0)` und `.page-scroll` zurück.
