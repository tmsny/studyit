// Firebase-Anmeldung am App-Start (Benutzername oder E-Mail + Passwort).
// Der KI-Zugang läuft über den Cloudflare-Worker; lokal wird kein API-Key gespeichert.
(() => {
  const box = $('fauth');
  if (!box) return;
  const form = $('fauth-form'), user = $('fa-user'), pass = $('fa-pass');
  const err = $('fa-err'), loginBtn = $('fa-login'), regBtn = $('fa-register');
  const FB = window.studyitFirebase;
  const CFG = window.STUDYIT_FIREBASE || {};
  const configured = !!(FB && CFG.apiKey && !/^DEIN_/.test(CFG.apiKey));

  // Alte lokal gespeicherte KI-Zugangsdaten entfernen (Key gehört in den Worker).
  try { localStorage.removeItem('si.ai'); } catch { }

  if (!configured) { box.hidden = true; return; }

  const MSG = {
    'auth/invalid-credential': 'Benutzername oder Passwort falsch.',
    'auth/wrong-password': 'Benutzername oder Passwort falsch.',
    'auth/user-not-found': 'Benutzername oder Passwort falsch.',
    'auth/invalid-email': 'Ungültige E-Mail-Adresse.',
    'auth/email-already-in-use': 'Dieser Benutzername ist schon vergeben.',
    'auth/weak-password': 'Passwort zu kurz (mind. 6 Zeichen).',
    'auth/too-many-requests': 'Zu viele Versuche – bitte kurz warten.',
    'auth/network-request-failed': 'Keine Verbindung. Bitte Internet prüfen.',
    'auth/operation-not-allowed': 'Anmeldung ist auf dem Server nicht aktiviert.'
  };
  const msg = e => MSG[e && e.code] || String((e && (e.message || e.code)) || e || 'Unbekannter Fehler');
  const hide = () => { box.hidden = true; };
  const show = () => { box.hidden = false; setTimeout(() => user.focus(), 50); };

  function emailFor(value) {
    const v = String(value || '').trim();
    if (!v) throw new Error('Bitte Benutzername oder E-Mail eingeben.');
    if (v.includes('@')) return v.toLowerCase();
    if (!/^[a-z0-9._-]{3,24}$/i.test(v)) {
      throw new Error('Benutzername: 3–24 Zeichen, nur Buchstaben, Zahlen, Punkt, _ oder -.');
    }
    return v.toLowerCase() + '@studyit.local';
  }

  let busy = false;
  async function run(fn) {
    if (busy) return;
    busy = true; err.textContent = '';
    loginBtn.disabled = regBtn.disabled = true;
    try { await fn(); hide(); }
    catch (e) { err.textContent = msg(e); show(); }
    finally { busy = false; loginBtn.disabled = regBtn.disabled = false; }
  }

  form.onsubmit = e => {
    e.preventDefault();
    run(async () => {
      const email = emailFor(user.value), pw = pass.value;
      if (pw.length < 6) throw new Error('Passwort mind. 6 Zeichen.');
      await FB.signIn(email, pw);
    });
  };

  regBtn.onclick = () => run(async () => {
    const email = emailFor(user.value), pw = pass.value;
    if (pw.length < 6) throw new Error('Passwort mind. 6 Zeichen.');
    await FB.signUp(email, pw);
  });

  FB.onAuth(u => {
    if (u) {
      hide();
      // Jeden Nutzer beim Start im Admin-Panel registrieren.
      try { window.studyitAI?.refreshQuota?.().catch(() => { }); } catch { }
    } else show();
  });
  show();
})();
