// ---------- bold and color in notes ----------

const STYLES = [['bold', '굵게'], ['red', '빨강'], ['orange', '주황'], ['green', '초록'], ['blue', '파랑'], ['none', '지우기']];

// Marked text as elements; used by the view screen and the editable box.
const styled = text => parseMarks(text).map(({ text, bold, color }) => bold || color
  ? h('span', { textContent: text, className: [bold ? 'sb' : '', color ? 's-' + color : ''].filter(Boolean).join(' ') })
  : text);

// What the editable box holds, as runs. Its only elements are styled spans and the browser's line breaks.
function boxRuns(node, bold = false, color = '') {
  if (node.nodeType === 3) return [{ text: node.data, bold, color }];
  if (node.nodeName === 'BR') return node.nextSibling || node.parentNode.nextSibling ? [{ text: '\n', bold, color }] : [];
  const strong = bold || Boolean(node.classList?.contains('sb'));
  const named = [...node.classList ?? []].find(c => c.startsWith('s-'))?.slice(2) ?? color;
  return [...node.childNodes].flatMap(child => boxRuns(child, strong, named));
}

const draw = (box, text) => box.replaceChildren(...styled(text), ...(text.endsWith('\n') ? [h('br', {})] : []));

// A box that shows the style and writes the marked text into the textarea the form reads.
function richBox(area) {
  const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  const box = h('div', { className: 'rich ' + area.className, role: 'textbox', ariaMultiLine: 'true', ariaLabel: area.ariaLabel ?? area.placeholder });
  box.setAttribute('contenteditable', 'plaintext-only');
  box.dataset.empty = area.placeholder;
  draw(box, area.value);
  box.area = area;
  box.write = () => {
    value.set.call(area, writeMarks(boxRuns(box)));
    area.dispatchEvent(new Event('input', { bubbles: true }));
  };
  box.oninput = event => { event.stopPropagation(); box.write(); };
  // The form also sets or focuses the textarea itself.
  Object.defineProperty(area, 'value', { get: () => value.get.call(area), set: text => { value.set.call(area, text); draw(box, text); } });
  area.focus = options => box.focus(options);
  area.hidden = true;
  return box;
}

// Where the selection starts and ends, counted in the characters of the box.
function selected(box) {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!box.contains(range.startContainer) || !box.contains(range.endContainer)) return null;
  const before = document.createRange();
  before.selectNodeContents(box);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return [start, start + range.toString().length];
}

function select(box, start, end) {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let at = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (start >= at && start < at + node.length) range.setStart(node, start - at);
    if (end > at && end <= at + node.length) { range.setEnd(node, end - at); break; }
    at += node.length;
  }
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

let styleBox = null; // the box the bar acts on
const styleBar = h('div', { className: 'stylebar', role: 'toolbar', ariaLabel: '글자 꾸미기' }, ...STYLES.map(([style, label]) => {
  const b = button(style === 'bold' || style === 'none' ? label : '', () => {
    const at = styleBox && selected(styleBox);
    if (!at) return;
    draw(styleBox, writeMarks(styleRuns(boxRuns(styleBox), ...at, style)));
    styleBox.write();
    select(styleBox, ...at);
  }, style === 'bold' || style === 'none' ? style : 'dot s-' + style);
  b.ariaLabel = label;
  b.onpointerdown = event => event.preventDefault(); // keeps the selection and the keyboard
  return b;
}));

document.addEventListener('selectionchange', () => {
  const node = getSelection().anchorNode;
  const box = (node?.nodeType === 3 ? node.parentElement : node)?.closest?.('.rich');
  if (!box || !selected(box)) { styleBar.remove(); styleBox = null; return; }
  styleBox = box;
  const home = box.closest('dialog') ?? document.body; // an open dialog covers the rest of the page
  if (styleBar.parentElement !== home) home.append(styleBar);
});
addEventListener('hashchange', () => styleBar.remove());

// Every long text box of the note editor, whenever the form draws it.
new MutationObserver(() => {
  if (!location.hash.startsWith('#/note/')) return;
  for (const area of document.querySelectorAll('.sheet textarea, .blocksheet textarea')) {
    area.rich ??= richBox(area);
    if (area.nextSibling !== area.rich) area.after(area.rich);
  }
}).observe(document.body, { childList: true, subtree: true });
