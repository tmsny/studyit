# StudyIt AI-Worker

Der Worker ist der einzige Zugang zu DeepSeek. Er prüft das Firebase-ID-Token,
zählt die verbrauchten Tokens pro Nutzer in D1 und lehnt Anfragen ab, sobald das
Limit erreicht ist. Der DeepSeek-API-Key liegt nur als Worker-Secret vor und wird
nie an die App ausgeliefert.

## Endpunkte

- `GET /health` – Status (KI an/aus, Wartung)
- `GET /ai/usage` – `{ used, limit, remaining, percent, service }` (Bearer-Token nötig)
- `POST /ai/chat` – `{ messages, json_mode, temperature, max_tokens }` (Bearer-Token nötig)
- `GET /admin` – Admin-Panel (Login)
- `/admin/api/*` – geschützte Admin-API

## Admin-Panel

**URL:** `https://studyit-ai.tomy-blasbichler.workers.dev/admin`

Funktionen:

- Alle Nutzer mit E-Mail, Verbrauch, Limit, Status und letzter Aktivität
- Suche, Filter, Sortierung, Pagination, CSV-Export
- Budget hinzufügen (einzeln oder gesammelt), Limit setzen, Verbrauch zurücksetzen
- Nutzer deaktivieren, bannen (mit Nachricht) oder löschen
- Einzel- und Bulk-Aktionen
- KI-Service global an/aus, Wartungsmodus mit Nachricht
- Standard-Limit und Ankündigung ändern
- Letzte KI-Aktivität und Statistiken

### Login-Secrets

```powershell
cd worker
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler deploy
```

`SESSION_SECRET` ist ein zufälliger String (z. B. 64 Hex-Zeichen). Das
Admin-Passwort wird nur gehasht verglichen; die Session läuft nach 12 Stunden ab.
Login-Versuche werden pro IP begrenzt.

## Einmalige Einrichtung

```powershell
cd worker
npx wrangler d1 execute studyit-sync --remote --file schema.sql
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler deploy
```

Bei einer bestehenden Datenbank stattdessen `migrate_admin.sql` ausführen.

## Limit / Nutzer zurücksetzen

```powershell
npx wrangler d1 execute studyit-sync --remote --command "DELETE FROM usage WHERE uid = '<FIREBASE_UID>'"
```
