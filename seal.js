// The repository access key travels inside the public app only in locked form.
// It can be opened only with the passphrase, which is stored nowhere.

(() => {
  const ITERATIONS = 600000; // makes every guess at the passphrase slow
  const encode = bytes => btoa(String.fromCharCode(...bytes));
  const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

  // Phones and computers may type the same Korean text differently; spacing is forgiven too.
  const normalize = phrase => phrase.normalize('NFC').trim().replace(/\s+/g, ' ');

  // Anyone can try guesses against the locked key, so short phrases are refused.
  function isStrongPhrase(phrase) {
    const text = normalize(phrase);
    const letters = text.replace(/ /g, '').length;
    return letters >= 20 || (new Set(text.split(' ')).size >= 5 && letters >= 12);
  }

  async function deriveKey(phrase, salt, iterations) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(normalize(phrase)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function seal(secret, phrase) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(phrase, salt, ITERATIONS), new TextEncoder().encode(secret));
    return { iterations: ITERATIONS, salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(data)) };
  }

  // Resolves to null when the passphrase is wrong.
  async function open(sealed, phrase) {
    const key = await deriveKey(phrase, decode(sealed.salt), sealed.iterations);
    try {
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(sealed.iv) }, key, decode(sealed.data)));
    } catch {
      return null;
    }
  }

  const api = { seal, open, isStrongPhrase };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Seal = api;
})();
