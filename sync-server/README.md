# StudyIt Sync-Server (Cloudflare Worker + D1)

Speichert **nur verschlüsselte Datensätze**. Die Verschlüsselung passiert in der App (Ende-zu-Ende) – der Server kennt weder dein Passwort noch die Schlüssel noch den Klartext.

## Einrichten (einmalig, ca. 10 Minuten, kostenlos)

```bash
cd sync-server
npx wrangler login
npx wrangler d1 create studyit-sync          # gibt eine database_id aus -> in wrangler.toml eintragen
npx wrangler d1 execute studyit-sync --remote --file=schema.sql
npx wrangler secret put SETUP_CODE           # langen, zufälligen Einrichtcode wählen (schützt vor fremden Konten)
npx wrangler deploy                          # zeigt die URL: https://studyit-sync.<dein-name>.workers.dev
```

## In der App

1. **Gerät 1** (z. B. Windows): Optionen → Cloud-Sync → „Neu einrichten“ → Server-URL, Sync-Name, Sync-Passwort (mind. 10 Zeichen, am besten ein Satz) und den Einrichtcode eintragen.
2. **Gerät 2** (z. B. Android): Optionen → Cloud-Sync → „Gerät verbinden“ → gleiche URL, gleicher Name, gleiches Passwort (kein Einrichtcode nötig).

## Was synchronisiert wird
Design/Notenoptionen, Fach-Kürzel, Hausaufgaben-Häkchen und der komplette Lernplan. **Nie** Register-Zugangsdaten, Session oder Register-Daten.

## Sicherheit in Kürze
- AES-256-GCM, Schlüssel aus Name + Passwort via PBKDF2 (600 000 Runden) + HKDF. Passwort und Rohschlüssel werden nirgends gespeichert; der Basisschlüssel liegt als nicht exportierbarer Schlüssel in der App.
- Der Server sieht nur: Anzahl, Größe und Zeitpunkt der Datensätze (Namen sind per HMAC verschleiert).
- Passwort vergessen = Cloud-Daten nicht wiederherstellbar (lokale Daten auf den Geräten bleiben).
- Konten werden nur mit Einrichtcode angelegt; Größen- und Mengenlimits verhindern Missbrauch.
