# Firebase einrichten (einmalig, nur der Entwickler)

Alle Nutzer teilen sich **ein** Firebase-Projekt. Sie melden sich in der App nur mit E-Mail und Passwort an – niemand muss eine eigene Datenbank anlegen. Jeder sieht nur seine eigenen Daten (Regeln in `firestore.rules`).

1. [console.firebase.google.com](https://console.firebase.google.com) → **Projekt hinzufügen** (Google Analytics kannst du ausschalten).
2. **Build → Authentication → Los geht's → Anmeldemethode → E-Mail/Passwort** aktivieren.
   - Empfohlen: unter *Einstellungen* den Schutz vor E-Mail-Enumeration aktivieren und eine Passwortrichtlinie (mind. 8 Zeichen) setzen.
3. **Build → Firestore Database → Datenbank erstellen** → *Produktionsmodus* → Standort z. B. `eur3 (Europa)`.
4. Tab **Regeln** öffnen, den Inhalt von `firestore.rules` einfügen und **Veröffentlichen**.
5. **Projekteinstellungen (Zahnrad) → Allgemein → Deine Apps → Web-App (</>)** anlegen und die angezeigte Konfiguration in `src/js/firebase-config.js` eintragen (`apiKey`, `authDomain`, `projectId`, `appId`).
6. App neu bauen/veröffentlichen. Nutzer: **Optionen → Cloud-Sync → Registrieren** bzw. **Anmelden**.

## Was synchronisiert wird
Design/Notenoptionen, Fach-Kürzel, Hausaufgaben-Häkchen und der Lernplan. **Nie** Register-Zugangsdaten, Session oder Register-Daten.

## Sicherheit und Grenzen
- Zugriff nur mit Anmeldung, jeder nur auf `users/<eigene-uid>/…`; Datenformat und Größe sind in den Regeln begrenzt; Übertragung per HTTPS.
- Die Daten sind **nicht Ende-zu-Ende verschlüsselt**: Als Projektinhaber kannst du sie in der Firebase-Konsole einsehen. Es sind nur Einstellungen und Lernplan.
- Der `apiKey` in der App ist kein Geheimnis. Optional kannst du ihn in der Google-Cloud-Konsole auf deine App einschränken und Firebase App Check aktivieren.
- Das kostenlose Spark-Kontingent reicht für viele Nutzer (Datenmenge pro Nutzer ist winzig).
- Offline: Änderungen landen in einer dauerhaften Warteschlange und werden gesendet, sobald wieder Internet da ist. Bei Konflikten gewinnt die spätere Änderung.
