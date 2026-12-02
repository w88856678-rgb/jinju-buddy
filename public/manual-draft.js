import { api } from './ui.js';
import { fontReady, layoutQuote } from './led-layout.js';

export function bindManualDraft(field, publish) {
  const el = id => document.getElementById(id);
  const box = el('manual-suggestion'), status = el('manual-draft-status');
  const preview = el('manual-draft-lines'), send = el('manual-draft-send'), retry = el('manual-draft-retry');
  let available = false, busy = false, composing = false, pasted = false;
  let edited = false, revision = 0, timer, request, suggestion, pressed;

  function clear() {
    revision++;
    clearTimeout(timer);
    request?.abort();
    request = undefined;
    suggestion = undefined;
    preview.replaceChildren();
    send.hidden = true;
    send.disabled = true;
    retry.hidden = true;
    box.hidden = true;
    status.textContent = '';
  }

  function source() { return field.value; }
  function schedule(immediately = false) {
    clear();
    const text = source();
    if (composing || !text.trim() || !available) return;
    box.hidden = false;
    if ([...text].length > 6000) {
      status.textContent = '原稿超过 6000 字，请选取其中一段。';
      return;
    }
    status.textContent = '正在整理…';
    const ticket = revision;
    const current = () => ticket === revision && source() === text && !composing;
    const run = async () => {
      if (!current()) return;
      const controller = new AbortController();
      request = controller;
      const waiting = setTimeout(() => {
        if (current()) status.textContent = 'Luna 仍在整理，你可以继续编辑。';
      }, 3000);
      try {
        const result = await api('manual-draft', 'POST', { text }, controller.signal);
        await fontReady;
        if (!current()) return;
        const layout = result.lines && layoutQuote(result.lines.join('\n'));
        if (!layout) {
          status.textContent = result.message || '建议稿未能放进两行，请缩短原稿或重新整理。';
          retry.hidden = false;
          return;
        }
        suggestion = { ticket, text, display:layout.lines.join('\n') };
        status.textContent = result.review ? '两行建议 · 请核对专名或原意' : '上屏建议';
        preview.replaceChildren(...layout.lines.map(line => {
          const span = document.createElement('span');
          span.textContent = line;
          return span;
        }));
        send.hidden = false;
        send.disabled = busy;
      } catch (error) {
        if (!current() || controller.signal.aborted) return;
        status.textContent = error.status === 429 ? error.message : '这次整理未完成，可以重试。';
        retry.hidden = false;
      } finally {
        clearTimeout(waiting);
        if (request === controller) request = undefined;
      }
    };
    if (immediately) void run();
    else timer = setTimeout(run, 500);
  }

  field.addEventListener('compositionstart', () => { composing = true; clear(); });
  field.addEventListener('compositionend', () => { composing = false; schedule(); });
  field.addEventListener('paste', () => {
    pasted = true;
    setTimeout(() => { pasted = false; }, 0);
  });
  field.addEventListener('input', e => {
    edited = true;
    if (e.isComposing || composing) { clear(); return; }
    schedule(e.inputType === 'insertFromPaste' || pasted);
    pasted = false;
  });
  retry.onclick = () => schedule(true);
  // A held mouse button or space key must not send a replacement that arrived after press.
  send.onpointerdown = () => { pressed = suggestion; };
  send.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') pressed = suggestion; };
  send.onpointercancel = send.onblur = () => { if (pressed !== undefined) pressed = null; };
  send.onclick = () => {
    const chosen = pressed === undefined ? suggestion : pressed;
    pressed = undefined;
    if (busy || !available || !chosen || chosen !== suggestion ||
        chosen.ticket !== revision || chosen.text !== source()) return;
    publish({kind:'quote',text:chosen.display,manualLines:true});
  };
  window.addEventListener('pagehide',clear);
  return {
    update(enabled, publishing) {
      busy = Boolean(publishing);
      if (enabled !== available) {
        available = enabled;
        if (enabled && edited) schedule();
        else clear();
      }
      send.disabled = busy || !suggestion;
    },
    get composing() { return composing; },
  };
}
