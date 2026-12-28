# AI-Agent Briefing: Multiplayer-Server & Cloud-Run-Deployment

## 1. Multiplayer-Regeln & Server-Invarianten (`server.js`)

1. **Authoritative Server-Logik (Anti-Cheat):**
   - `room.game` liegt ausschließlich im Server-Speicher.
   - Jeder Client erhält über `serializeRoomForHuman()` nur `sanitizeStateForPlayer(room.game, viewerHuman.playerId)`.
   - Jeder Spielzug (`game_action`) wird über `applyAction()` serverseitig validiert.
2. **Cookie-Sessions & Reload-Recovery:**
   - Cookie `skyjo_sid` (`HttpOnly`, `SameSite=Lax`, `Secure` in Cloud/HTTPS, 7 Tage) wird bereits bei `GET /` und `GET /api/session` gesetzt.
   - Ein Browser-Reload während Lobby oder Spiel löst `rejoinDeadline = Date.now() + 30_000` aus; der Spieler behält seinen Platz.
   - Nach 30 s ohne Reconnect übernimmt ein Bot (`replacementBotDifficulty`, Default `medium` / `Freizeit 1000`). Kommt der Spieler später über denselben Browser zurück, übernimmt er seinen Platz wieder vom Bot!
   - Wenn kein aktiver Mensch mehr im Raum ist (`getActiveHumanCount(room) === 0`), wird der Raum automatisch geschlossen und alle Timer werden aufgeräumt.
   - Alle Fristen laufen über `startRejoinGrace()`. Der Timer prüft den Raum-Status erst beim Ablauf (Lobby: Platz frei, Spiel: Bot übernimmt), weil das Spiel dazwischen starten oder enden kann.
   - **Nach Spielende** bleiben alle im Raum: Der Host schickt `start_game` (Nochmal spielen) oder `return_to_lobby`. Getrennte Spieler behalten ihren Platz: in der Lobby mit neuer 30-s-Frist, beim Rematch spielt nach Ablauf der Frist ein Bot für sie.
3. **Explizite `+ Bot`-Lobby (wichtig!):**
   - Neue Räume starten mit **`botCount: 0`** (keine vorbefüllten Bot-Slider!).
   - Der Host fügt Bots gezielt per `+ Bot hinzufügen` hinzu (`update_settings` mit `botCount` & `botSlotDifficulties`), bis max. 8 Plätze (`humans + bots <= 8`).
   - Tritt ein neuer Mensch bei, wenn `humans + bots === 8`, wird automatisch 1 Bot-Platz freigemacht, sodass Menschen bis 8 echte Spieler immer beitreten können.
   - **Start-Bedingung:** `lobby.canStart` ist erst `true`, wenn **mindestens 2 menschliche Spieler verbunden** sind.
4. **Spielende-Grenzen:**
   - `targetPoints`: **`50` bis `200`** (Default `100`, Presets `50` / `100` / `Eigene` in 5er-Schritten).
   - `targetRounds`: **`1` bis `15`** (Default `5`).
   - `turnTimerSeconds`: `0` (Aus, Default) oder `10` bis `90`. In der Lobby per Schalter; Einschalten startet bei `30`, danach `+/−` in 10er-Schritten. Gilt **pro ganzem Zug** (bzw. pro Startkarten-Phase): Ziehen, Abwerfen oder ein Reconnect verlängern die Zeit nicht (`armTurnDeadline`).
5. **QR-Code & Einladungs-Links:**
   - Direkt-Link-Format: `https://<host>/?room=<CODE>`.
   - `server.js` leitet `GET *` (außer `/api/*`) auf `public/index.html` weiter; `app.js` liest `?room=CODE` beim Start aus und tritt automatisch bei.
   - `public/js/qr.js` erzeugt den QR-Code lokal als Vektor-SVG (keine externe API nötig, bis 106 Bytes URL-Länge).

---

## 2. Deployment auf Google Cloud Run (Starter Tier)

### Aktive Live-Konfiguration
- **GCP-Projekt:** `ancient-manifest-93zd3` (Google Cloud Starter Tier — **kostenlos, keine bezahlten Upgrades ohne explizite Freigabe!**)
- **Region:** `europe-west2` (kanonische Starter-Tier-Region)
- **Service-Name:** `skyjo`
- **Live-URL:** `https://skyjo-628688347990.europe-west2.run.app`

### Exakter Deploy-Befehl (Starter Tier)

Wichtig: Auf Starter Tier **niemals** `gcloud services enable`, `gcloud builds submit`, `Dockerfile`-Builds oder `--max-instances=1` verwenden! Immer `gcloud alpha run deploy` mit `--no-build --base-image=nodejs22 --run-upload --max=1 --no-cpu-boost`:

```bash
CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy skyjo \
  --project=ancient-manifest-93zd3 \
  --source . \
  --no-build \
  --base-image=nodejs22 \
  --run-upload \
  --region=europe-west2 \
  --allow-unauthenticated \
  --max=1 \
  --no-cpu-boost \
  --labels=managed-by=antigravity \
  --quiet
```

### Hinweis zu In-Memory Multiplayer auf Cloud Run
- Da `--max=1` gesetzt ist, landen alle WebSocket-Verbindungen auf derselben einzelnen Instanz (perfekt für In-Memory-Räume ohne Redis!).
- Bei einem neuen Deploy werden laufende In-Memory-Multiplayer-Räume zurückgesetzt; Singleplayer-Fortschritt, Elo und gespeicherte Partien liegen im `localStorage` des Clients und bleiben vollständig erhalten.
