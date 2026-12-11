# StudyIt AI-Worker

Der Worker ist der einzige Zugang zu DeepSeek. Er prüft das Firebase-ID-Token,
zählt die verbrauchten Tokens pro Nutzer in D1 und lehnt Anfragen ab, sobald das
Limit von **80.000 Tokens** erreicht ist. Der DeepSeek-API-Key liegt nur als
Worker-Secret vor und wird nie an die App ausgeliefert.

## Endpunkte

- `GET /health` – Status
- `GET /ai/usage` – `{ used, limit, remaining, percent }` (Bearer-Token nötig)
- `POST /ai/chat` – `{ messages, json_mode, temperature, max_tokens }` (Bearer-Token nötig)

## Einmalige Einrichtung

```powershell
cd worker
npx wrangler d1 execute studyit-sync --remote --file schema.sql
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler deploy
```

`DEEPSEEK_API_KEY` wird interaktiv eingegeben und liegt danach ausschließlich in
Cloudflare. Die App speichert keinen API-Key.

## Limit

Das Limit steht in `wrangler.toml` (`TOKEN_LIMIT = "80000"`). Der Verbrauch wird
kumuliert in `usage` gespeichert. Zum Zurücksetzen eines Kontos:

```powershell
npx wrangler d1 execute studyit-sync --remote --command "DELETE FROM usage WHERE uid = '<FIREBASE_UID>'"
```
