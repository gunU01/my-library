// ---------- start, new version ----------

addEventListener('unhandledrejection', event => alert('저장하거나 불러오지 못했습니다: ' + event.reason?.message));
applySettings();
if (unlocked) render().then(syncNow);
else if (SEALED_KEY) passphraseScreen();
else lockScreen();
if ('serviceWorker' in navigator) {
  // The page keeps running the code it started with, so a new version needs a reload. It waits for
  // the home screen with no dialog open, where nothing typed or being read can be interrupted.
  let controlled = Boolean(navigator.serviceWorker.controller); // false on a first visit
  let updated = false;
  const applyUpdate = () => {
    if (updated && unlocked && !(location.hash.split('/')[1] ?? '') && !document.querySelector('dialog[open]')) location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    updated ||= controlled;
    controlled = true;
    applyUpdate();
  });
  addEventListener('hashchange', applyUpdate);
  navigator.serviceWorker.register('sw.js').then(registration => {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) registration.update().catch(() => {}); // offline: try again next time
    });
  });
}
