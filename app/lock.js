// ---------- lock ----------

// Asked once per device. With a sealed key the passphrase also connects sync. Without one,
// the 4-digit code is only a light barrier: it is visible in the public source.
const PIN = '9999';
// A new sealed key (for example after the old one expired) asks again once.
const LOCK_ID = SEALED_KEY ? SEALED_KEY.iv : PIN;
let unlocked = load('unlocked', null) === LOCK_ID && (!SEALED_KEY || load('sync', null) !== null);

function enterApp() {
  unlocked = true;
  store('unlocked', LOCK_ID);
  render().then(syncNow);
}

function passphraseScreen() {
  const message = h('p', { role: 'status', textContent: '암호 문장을 입력해 주세요. 이 기기에서는 처음 한 번만 물어봐요.' });
  // A plain text box on purpose: password fields and masking get in the way of Korean input.
  const input = h('input', { type: 'text', id: 'phrase', ariaLabel: '암호 문장', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
  input.setAttribute('autocorrect', 'off');
  const submit = h('button', { className: 'primary', textContent: '들어가기' });
  const form = h('form', {}, input, submit);
  const screen = h('div', { className: 'lock' }, h('h1', { textContent: '내 서재' }), message, form);

  form.onsubmit = async event => {
    event.preventDefault();
    if (!input.value.trim() || submit.disabled) return;
    submit.disabled = true;
    message.textContent = '확인하는 중이에요.';
    const key = await Seal.open(SEALED_KEY, input.value);
    submit.disabled = false;
    if (!key) {
      message.textContent = '암호 문장이 맞지 않아요. 다시 입력해 주세요.';
      form.classList.remove('wrong');
      void form.offsetWidth; // restart the shake
      form.classList.add('wrong');
      input.select();
      return;
    }
    store('sync', { token: key });
    store('syncStatus', {});
    if (load('sync', null)?.token !== key) {
      message.textContent = '이 브라우저에서는 저장할 수 없어요. 개인정보 보호 모드를 끄고 다시 열어 주세요.';
      return;
    }
    navigator.storage?.persist?.();
    vanish(screen);
    enterApp();
  };
  document.body.append(screen);
}

function lockScreen() {
  let typed = '';
  const dots = h('div', { className: 'dots' }, ...Array.from(PIN, () => h('i', {})));
  const message = h('p', { role: 'status', textContent: '비밀번호 4자리를 입력해 주세요.' });
  const fill = () => [...dots.children].forEach((dot, i) => dot.classList.toggle('on', i < typed.length));

  function press(key) {
    if (key === '⌫') typed = typed.slice(0, -1);
    else if (typed.length < PIN.length) typed += key;
    dots.classList.remove('wrong');
    fill();
    if (typed.length < PIN.length) return;
    if (typed === PIN) {
      removeEventListener('keydown', onKey);
      vanish(screen);
      enterApp();
      return;
    }
    typed = '';
    fill();
    void dots.offsetWidth; // restart the shake
    dots.classList.add('wrong');
    message.textContent = '비밀번호가 맞지 않아요. 다시 입력해 주세요.';
  }
  function onKey(event) {
    if (/^\d$/.test(event.key)) press(event.key);
    else if (event.key === 'Backspace') press('⌫');
  }

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map(key => {
    if (!key) return h('span', {});
    const b = button(key, () => press(key), 'key');
    if (key === '⌫') b.ariaLabel = '지우기';
    return b;
  });
  const screen = h('div', { className: 'lock' }, h('h1', { textContent: '내 서재' }), message, dots, h('div', { className: 'keypad' }, ...keys));
  addEventListener('keydown', onKey);
  document.body.append(screen);
}
