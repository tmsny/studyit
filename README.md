# StudyIt

StudyIt ist eine Lern-App für Schule und Studium: Stundenplan, Noten, Aufgaben, Lernplan, Karteikarten mit Spaced Repetition und KI-Kurse aus eigenem Stoff. Läuft als Tauri-App auf Windows und Android; Cloud-Sync über Firebase ist optional.

## Projektstruktur

```
studyit/
├─ src/                     Frontend (wird von Tauri gebündelt)
│  ├─ index.html
│  ├─ js/                   App-Logik
│  │  ├─ app.js             Shell, Navigation, Optionen
│  │  ├─ lernplan.js        Lernplan & Kalender
│  │  ├─ karten.js          Karteikarten (SRS, Anki-Import)
│  │  ├─ ki.js              DeepSeek-Anbindung & Lernpfad-Logik
│  │  ├─ lernen.js          KI-Kurse, Lektionen, Tutor
│  │  ├─ sync.js            Firebase-Cloud-Sync
│  │  ├─ mobile.js          Android-Navigation (4 Tabs + Extras)
│  │  └─ firebase-config.js Firebase-Web-Konfiguration
│  ├─ css/                  Themes und Komponenten-Styles
│  ├─ vendor/               Gebündelte Fremdbibliotheken (Firebase, sql.js, Anki-Parser)
│  └─ assets/               Logo & statische Dateien
├─ src-tauri/               Rust-Backend, Tauri-Konfiguration, Icons
├─ worker/                  Cloudflare Worker (KI-Proxy, Token-Limit, DeepSeek-Secret)
├─ firebase/                Firestore-Regeln & Anleitung
├─ .github/workflows/       Nightly- und Release-Builds
├─ firebase.json
└─ firebase-config-Hinweis: siehe src/js/firebase-config.js
```

## Entwicklung

Voraussetzungen: Node.js 20+, Rust (stable), Tauri-CLI (wird per `npx` geladen).

```powershell
# Windows-Build (inkl. Installer)
cd src-tauri
npx --yes @tauri-apps/cli@2 build
```

Für signierte Updater-Builds:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE\.tauri\studyit.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
```

Android baut die CI (`.github/workflows/android.yml`), lokal wird das Android-SDK benötigt.

## Konto & KI

- Die App startet mit der **StudyIt-Anmeldung** (Firebase Auth, Benutzername oder E-Mail + Passwort). Der 2FA-Code ist einklappbar; das Register-Passwort kann als Account-Passwort übernommen werden.
- KI-Anfragen (Kurse, Tutor) gehen ausschließlich über den **Cloudflare Worker** in `worker/`.
- Der **DeepSeek-API-Key liegt nur als Worker-Secret** vor und wird nie an die App ausgeliefert.
- Jedes Konto hat **80.000 Tokens**; der Worker zählt den Verbrauch in D1 und lehnt Anfragen über dem Limit ab.
- Einrichtung und Zurücksetzen des Limits: siehe [`worker/README.md`](worker/README.md).
- **Admin-Panel:** https://studyit-ai.tomy-blasbichler.workers.dev/admin – Nutzer, Budgets, Bans, Wartung, Statistiken.

## Versionierung & Releases

- **Release-Versionen** haben immer das Format `0.NN.00` (z. B. `0.16.0`) und werden nur veröffentlicht, wenn Build und Tests grün sind.
- **Nightly-Builds** (`nightly`-Branch) erhalten automatisch `0.NN.(patch+1)-<run>` und dienen nur zum Testen.
- Ein Release entsteht durch einen Tag `v0.16.0`: Der Release-Workflow baut Windows-Installer und die Android-APK und veröffentlicht sie als GitHub-Release inklusive `latest.json` für den Updater.
- Nightly-Releases werden vom `nightly`-Workflow erzeugt; der stabile Updater liest `releases/latest/download/latest.json`.

## Firebase

Die Einrichtung ist in [`firebase/README.md`](firebase/README.md) beschrieben. Die Web-Konfiguration liegt in `src/js/firebase-config.js`; die Regeln werden mit `firebase deploy --only firestore:rules` veröffentlicht.

## Lokale Daten

Einstellungen, Karten, Kurse und Fortschritt liegen lokal (localStorage/IndexedDB). Synchronisiert werden nur Einstellungen, Aufgaben-Häkchen, Lernplan und Karteikarten – keine Register-Zugangsdaten.
