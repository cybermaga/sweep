// SWEEP · ▶ 60-second demo — "A phone becomes a field radio."
// One click: the Mac prepares a REAL recorded drill in an isolated simulation incident (shared entrance code → own identity, Babylon door
// label → room hint, the rehearsal voice through local Whisper and the local model, the speaker's read-back answer, a separate blanket
// claim from Bravo, the coordinator's Apply through the normal path, a signed full floor checked by the phone's own verifier code), then
// this player replays that evidence on one clock. Nothing here writes to the caller's incident. Phone panels are an "iPhone preview".
// Sound: ONE transport — at most one spoken source at a time; the original clip owns its window; narration that would not fit is dropped
// to captions (never the clip). Every start/stop is logged in window.__demo.log for the listen test.
import { createCutaway, webglAvailable } from '/atlas/cutaway3d.js';
import { esc, lang } from '/atlas/i18n.js';
import { qrSvg } from '/atlas/sheets.js';


const DUR = 60000, GAP = 250;
const L = (en, ru) => (lang() === 'ru' ? ru : en);
const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// chapters (ms) — 00–05 entrance · 05–11 radio · 11–18 voice · 18–27 correction · 27–34 read-back · 34–42 decision · 42–53 handoff · 53–60 same map
const CH = [['entrance', 0], ['radio', 5000], ['voice', 11000], ['correction', 18000], ['readback', 27000], ['decision', 34000], ['handoff', 42000], ['same', 53000]];
const CH_NAME = { entrance: ['Entrance', 'Вход'], radio: ['Radio', 'Рация'], voice: ['Voice', 'Голос'], correction: ['Correction', 'Оговорка'], readback: ['Read-back', 'Переспрос'], decision: ['Decision', 'Решение'], handoff: ['Handoff', 'Передача'], same: ['Same map', 'Одна карта'] };
const chapterAt = (t) => CH.reduce((acc, c) => (t >= c[1] ? c[0] : acc), 'entrance');
// narration cue starts (ms); the clip starts at VOICE_AT and is never overlapped
const CUE = { intro: 400, radio: 5400, quote: 18600, readback: 27600, apply: 37400, handoff: 42600, close: 53600 };
const VOICE_AT = 12000, CLICK_AT = 37000;
const CAP = {
  entrance: ['At the entrance, scan once to join the building radio.', 'У входа один раз сканируете код — и вы в рации здания.'],
  radio: ['The internet can go down. The phone still reaches the Mac over local Wi-Fi.', 'Интернет может пропасть. Телефон всё равно достаёт до Mac по местной Wi-Fi.'],
  voice: ['Original drill recording · ', 'Оригинальная запись учения · '],
  correction: ['{asr} transcribes the voice. {model} picks out the correction. The map is still unchanged.', '{asr} расшифровывает голос. {model} находит поправку. Карта пока не изменилась.'],
  readback: ['The speaker confirms what was heard. The coordinator still decides.', 'Говорящий подтверждает, что его поняли. Решает всё равно координатор.'],
  decision: ['Babylon now needs a recheck. The door was reported locked.', 'Babylon теперь нужно перепроверить. Дверь заперта, так доложено.'],
  handoff: ['A prepared phone can verify this map with Wi-Fi and cellular off.', 'Подготовленный телефон проверяет эту карту без Wi-Fi и сотовой связи.'],
  same: ['One correction, one human decision, the same map in two hands.', 'Одна поправка, одно решение человека, одна карта в двух руках.'],
};

export async function openDemo(ctx) {
  if (document.getElementById('demo')) return;
  const prevFocus = document.activeElement;
  const el = document.createElement('section');
  el.id = 'demo'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', L('60-second demo', 'Демо · 60 секунд'));
  safeFill(el, `<div class="dm-top"><div class="dm-title"><b>${esc(L('A phone becomes a field radio.', 'Телефон становится рацией'))}</b><span>${esc(L('Reports stay on site. A coordinator updates the map.', 'Доклады остаются в здании. Карту обновляет координатор.'))}</span></div>
      <span class="dm-label" id="dmLabel">${esc(L('Recorded drill', 'Записанное учение'))}</span>
      <div class="dm-ctl"><button type="button" id="dmPause">${esc(L('Pause', 'Пауза'))}</button><button type="button" id="dmMute" aria-pressed="false">${esc(L('Sound on', 'Звук вкл.'))}</button><button type="button" id="dmCc" aria-pressed="true">${esc(L('Captions', 'Субтитры'))}</button><button type="button" id="dmReplay">${esc(L('Restart', 'Сначала'))}</button><button type="button" id="dmExit">${esc(L('Exit · Esc', 'Выход · Esc'))}</button></div></div>
    <div class="dm-progress" id="dmProg"><i id="dmBar"></i></div>
    <div class="dm-body" id="dmBody"><div class="dm-prep" id="dmPrep" role="status"><p>${esc(L('Preparing a recorded drill on this Mac: entrance code → door label → voice → transcript → proposal → read-back → decision → signed floor…', 'Mac готовит записанное учение: код входа → наклейка двери → голос → расшифровка → предложение → переспрос → решение → подписанная карта…'))}</p><button type="button" id="dmCancel" class="action-paper">${esc(L('Cancel', 'Отмена'))}</button></div></div>
    <p class="dm-cap" id="dmCap" aria-live="polite"></p>`);
  document.body.append(el); document.body.classList.add('demo-open');
  const $ = (s) => el.querySelector(s);
  const state = { t: 0, playing: false, last: 0, raf: 0, muted: false, cc: true, ch: null, painted: '', scene: null, audio: {}, startedAt: 0, endedAt: 0, destroyed: false, log: [], active: null, soundBlocked: false, gen: 0 };
  window.__demo = state;
  const timers = new Set(); const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (!state.destroyed) fn(); }, ms); timers.add(id); return id; };
  wireExit();                                                   // exit/cancel are live before any asynchronous preparation
  $('#dmCancel').onclick = exit;
  let ev, health;
  try {
    [ev, health] = await Promise.all([ctx.api('/api/demo/prepare', { method: 'POST' }), ctx.api('/api/health').catch(() => ({}))]);
  } catch (e) {
    if (state.destroyed) return;
    safeFill($('#dmPrep'), `<p><b>${esc(L('The drill could not be prepared.', 'Не удалось подготовить учение.'))}</b> ${esc(e.message)}</p><p>${esc(L('Nothing was changed.', 'Ничего не изменено.'))}</p><div class="end-acts"><button type="button" id="dmRetry" class="action-red">${esc(L('Try again', 'Повторить'))}</button><button type="button" id="dmCancel2" class="action-paper">${esc(L('Back to my incident', 'Назад к моему инциденту'))}</button></div>`);
    $('#dmRetry').onclick = () => { exit(); openDemo(ctx); }; $('#dmCancel2').onclick = exit;
    return;
  }
  if (state.destroyed) return;
  state.ev = ev;
  const ASR = /whisper/i.test(ev.voice.engine || '') ? 'Whisper' : (ev.voice.engine || L('Transcript', 'Расшифровка'));
  const asrModel = ((health && health.Whisper && health.Whisper.detail) || '').replace(/ \(.*\)$/, '') || ev.voice.engine;
  const MODEL = ev.proposal.engine === 'qwen' ? 'Qwen' : L('The rule checker', 'Проверка правил');
  const qwenModel = ((health && health.Qwen && health.Qwen.detail) || '').replace(/^model /, '').replace(/\.gguf$/, '');
  let before, after, st;
  try {
    [before, after, st] = await Promise.all([
      ctx.api(`/api/v10/state?session_uuid=${ev.session_uuid}&at=${ev.approval.op_before}`),
      ctx.api(`/api/v10/state?session_uuid=${ev.session_uuid}&at=${ev.approval.op_after}`),
      ctx.api(`/api/state?session_uuid=${ev.session_uuid}`),
    ]);
  } catch {
    if (!state.destroyed) $('#dmPrep').textContent = L('The drill data could not be loaded. Exit to return to your incident.', 'Не удалось загрузить данные учения. Нажмите «Выход».');
    return;
  }
  if (state.destroyed) return;
  const geo = await ctx.api(`/api/geometry/${st.manifest_sha256}`).catch(() => null); state.geo = geo; state.manifest = st.manifest;
  if (state.destroyed) return;
  const setup = await ctx.api('/api/setup').catch(() => ({}));
  await loadMedia(ev);
  if (state.destroyed) return;
  const host = ((setup.receiver_url || '').match(/^https:\/\/([^/]+)/) || [])[1] || 'mac.local:8445';
  $('#dmLabel').textContent = `${L('Recorded drill', 'Записанное учение')} · ${ev.prepared_at.slice(11, 16)} · ${L('simulation incident', 'учебный инцидент')}`;
  safeFill($('#dmProg'), `<i id="dmBar"></i>${CH.map(([k, at]) => `<button type="button" class="dm-chap" data-at="${at}" style="left:${(at / DUR) * 100}%" title="${esc(CH_NAME[k][lang() === 'ru' ? 1 : 0])}"><span>${esc(CH_NAME[k][lang() === 'ru' ? 1 : 0])}</span></button>`).join('')}`);
  safeFill($('#dmBody'), `<div class="dm-mac" id="dmMac">
      <div class="dm-entry" id="dmEntry"><div class="poster"><p class="poster-k">KALLE · CODE University · ${esc(L('main entrance', 'главный вход'))}</p><h3>${esc(L('Join the field radio', 'Подключиться к рации'))}</h3>
        <div class="poster-qr">${qrSvg(`https://${host}/ptt#join=…`, 'dm-poster-qr')}</div><p class="poster-s">${esc(L('Building Wi-Fi · no app · no internet needed', 'Wi-Fi здания · без приложения · интернет не нужен'))}</p>
        <p class="poster-n">${esc(L('Illustration of the entrance code — the live code is printed by the coordinator; its token is not shown here.', 'Иллюстрация кода входа — настоящий код печатает координатор; токен здесь не показан.'))}</p></div>
        <div class="cam-frame" aria-hidden="true"><div class="vf">${qrSvg(`https://${host}/ptt#join=…`, 'dm-vf-qr')}</div><span>${esc(L('iPhone Camera · reconstruction', 'Камера iPhone · реконструкция'))}</span></div>
        <p class="scenario">${esc(L('Scenario: power disruption during a fire drill.', 'Сценарий: перебои с питанием во время пожарного учения.'))}</p></div>
      <div class="dm-stage" id="dmStage"></div><div class="dm-labels" id="dmLabels" aria-hidden="true"></div><svg class="dm-lead" id="dmLead" aria-hidden="true"></svg>
      <div class="dm-counts" id="dmCounts"></div><div class="dm-rev" id="dmRev"></div>
      <div class="dm-credit" id="dmCredit" hidden></div>
      <div class="dm-qr" id="dmQr" hidden></div></div>
    <aside class="dm-sheet" id="dmSheet">
      <div class="dm-phone" id="dmRadio" hidden></div>
      <article class="dm-card" id="dmCard" hidden></article>
      <div class="dm-phone" id="dmRx" hidden></div>
      <div class="dm-end" id="dmEnd" hidden></div></aside>`);
  if (webglAvailable()) {
    state.scene = createCutaway($('#dmStage'), st.manifest, geo, {});
    if (state.scene && window.innerWidth > 900) {               // full-screen show: keep the building clear of the floating sheet, counters and credit
      const sheetW = Math.min(420, window.innerWidth * 0.34);
      state.scene.insets = { t: 120, r: Math.round(sheetW + 40), b: 110, l: 24 }; state.scene.fit(false);
    }
    state.scene && state.scene.paint(before.zones, {});
  } else safeFill($('#dmStage'), `<p class="dm-nogl">${esc(L('3D view unavailable in this browser — the evidence is unchanged.', '3D недоступно в этом браузере — данные те же.'))}</p>`);
  state.before = before; state.after = after;
  $('#dmPause').onclick = () => (state.playing ? pause() : play());
  $('#dmReplay').onclick = () => seek(0, true);
  $('#dmMute').onclick = () => { state.muted = !state.muted; $('#dmMute').setAttribute('aria-pressed', String(state.muted)); $('#dmMute').textContent = state.muted ? L('Sound off', 'Звук выкл.') : L('Sound on', 'Звук вкл.'); Object.values(state.audio).forEach((a) => { a.el.muted = state.muted; }); state.log.push({ t: Math.round(state.t), ev: state.muted ? 'mute' : 'unmute' }); };
  $('#dmCc').onclick = () => { state.cc = !state.cc; $('#dmCc').setAttribute('aria-pressed', String(state.cc)); $('#dmCap').hidden = !state.cc; };
  el.querySelectorAll('.dm-chap').forEach((b) => { b.onclick = () => seek(Number(b.dataset.at), true); });
  document.addEventListener('visibilitychange', onVis);
  play();

  // ------------------------------------------------------------------ one clock, one audio transport
  function onVis() { if (document.hidden && state.playing) pause(); }
  function stopAudio() { if (state.active) { const a = state.active; try { a.el.pause(); } catch { /* */ } state.log.push({ t: Math.round(state.t), ev: 'stop', src: a.key }); state.active = null; } }
  function play() {
    if (state.destroyed) return; if (state.t >= DUR) { state.t = 0; state.ch = null; state.painted = ''; }
    state.playing = true; state.last = performance.now(); if (!state.startedAt || state.t === 0) { state.startedAt = performance.now(); state.endedAt = 0; }
    $('#dmPause').textContent = L('Pause', 'Пауза'); cancelAnimationFrame(state.raf); state.raf = requestAnimationFrame(tick);
  }
  function pause() { state.playing = false; $('#dmPause').textContent = L('Resume', 'Продолжить'); cancelAnimationFrame(state.raf); stopAudio(); }
  function seek(t, go) { stopAudio(); state.t = t; state.ch = null; state.painted = ''; state.endedAt = 0; if (t === 0) state.startedAt = 0; if (state.scene && t === 0) state.scene.fit(false); render(t); if (go) play(); }
  function tick(now) {
    if (!state.playing || state.destroyed) return;
    state.t = Math.min(DUR, state.t + (now - state.last)); state.last = now;
    render(state.t); syncAudio(state.t);
    if (state.t >= DUR) { state.playing = false; state.endedAt = performance.now(); stopAudio(); $('#dmPause').textContent = L('Play again', 'Ещё раз'); return; }
    state.raf = requestAnimationFrame(tick);
  }
  function syncAudio(t) {
    const want = Object.values(state.audio).find((a) => !a.dropped && t >= a.at && t < a.at + a.dur * 1000) || null;
    if (state.active && state.active !== want) stopAudio();
    if (want && !state.active && state.playing) {
      state.active = want;
      try { want.el.currentTime = Math.max(0, (t - want.at) / 1000); } catch { /* */ }
      want.el.muted = state.muted;
      state.log.push({ t: Math.round(t), ev: 'start', src: want.key, offset_s: +((t - want.at) / 1000).toFixed(2), muted: state.muted });
      want.el.play().catch((e) => {
        if (e && e.name === 'NotAllowedError') soundBlocked();
        state.log.push({ t: Math.round(state.t), ev: 'blocked', src: want.key, err: e && e.name });
      });
    }
  }
  function soundBlocked() {
    if (state.soundBlocked) return; state.soundBlocked = true;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'dmEnable'; b.className = 'dm-enable'; b.textContent = L('Enable sound', 'Включить звук');
    b.onclick = () => { Object.values(state.audio).forEach((a) => { a.el.play().then(() => a.el.pause()).catch(() => {}); }); state.soundBlocked = false; b.remove(); stopAudio(); state.log.push({ t: Math.round(state.t), ev: 'sound-enabled' }); };
    $('.dm-ctl').prepend(b);
  }
  // ------------------------------------------------------------------ one pure render per frame from the evidence record
  function render(t) {
    $('#dmBar').style.width = `${(t / DUR) * 100}%`;
    const ch = chapterAt(t); const ru = lang() === 'ru' ? 1 : 0;
    if (ch !== state.ch) { enter(ch); state.ch = ch; }
    const v = state.audio.voice;
    if (ch === 'voice') {
      const words = (ev.voice.transcript || '').split(/\s+/);
      const k = v ? Math.max(0, Math.min(words.length, Math.ceil(((t - v.at) / (v.dur * 1000)) * words.length))) : words.length;
      safeFill($('#dmCap'), `<span class="cap-src">${esc(CAP.voice[ru])}${esc(L('English original', 'английский оригинал'))}</span> “${esc(words.slice(0, k).join(' '))}”`
        + (ru && k === words.length ? `<span class="cap-tr">${esc('Перевод: «Babylon чисто. Поправка. Babylon заперт. Я не смог войти.»')}</span>` : ''));
    } else $('#dmCap').textContent = CAP[ch][ru].replace('{asr}', ASR).replace('{model}', MODEL);
    const fade = Math.max(0, Math.min(1, (t - 3800) / 1200));
    $('#dmEntry').style.opacity = String(1 - fade); $('#dmEntry').style.pointerEvents = fade > 0.5 ? 'none' : '';
    $('#dmEntry').style.transform = reduced() ? 'none' : `scale(${1.04 - 0.04 * Math.min(1, t / 5000)})`;
    $('#dmStage').style.opacity = String(Math.max(0.1, fade)); $('#dmCounts').style.opacity = $('#dmRev').style.opacity = String(fade);
    if (ch === 'voice') level(t);
    if (ch === 'decision') pointer(t);
    lead(); labels();
  }
  function credit(html, wide = false) { const c = $('#dmCredit'); c.hidden = !html; c.classList.toggle('wide', wide); safeFill(c, html || ''); c.onclick = html ? () => explore() : null; }
  function enter(ch) {
    const sc = state.scene, slot = ev.room.slot;
    const show = (id, on) => { $(id).hidden = !on; };
    show('#dmRadio', ['radio', 'voice', 'readback'].includes(ch));
    show('#dmCard', ['correction', 'readback', 'decision', 'same'].includes(ch));
    show('#dmRx', ['handoff', 'same'].includes(ch)); show('#dmQr', ch === 'handoff'); show('#dmEnd', ch === 'same');
    el.classList.toggle('split', ch === 'handoff' || ch === 'same'); el.classList.toggle('same', ch === 'same');
    const applied = ['handoff', 'same'].includes(ch) || (ch === 'decision' && state.t >= CLICK_AT);
    counts(applied ? ev.map.counts_after : ev.map.counts_before, applied);
    safeFill($('#dmRev'), applied ? `${esc(L('Revision', 'Ревизия'))} <s>${ev.approval.op_before}</s> → <b>${ev.approval.op_after}</b>` : `${esc(L('Revision', 'Ревизия'))} <b>${ev.approval.op_before}</b>`);
    paintFor(ch, applied);
    if (sc && ch === 'radio') sc.focus(slot);
    if (sc && ch === 'entrance') sc.fit(false);
    if (['radio', 'voice', 'readback'].includes(ch)) radioPhone(ch);
    if (['correction', 'readback', 'decision', 'same'].includes(ch)) card(ch, applied);
    if (ch === 'handoff' || ch === 'same') responder();
    if (ch === 'handoff') safeFill($('#dmQr'), ev.signed.payload ? `<p class="qr-k">${esc(L('Mac · signed full floor', 'Mac · подписанная полная карта'))}</p>${qrSvg(ev.signed.payload, 'dm-qr-svg')}<p>${esc(L('Carries all 39 rooms, revision', 'Все 39 комнат, ревизия'))} ${ev.signed.op_rev} · ${ev.signed.chars} ${esc(L('chars', 'знаков'))}</p>` : '');
    if (ch === 'same') closing();
    credit({
      voice: `<b>${esc(L('Saved on the phone → received by the Mac', 'Сохранено на телефоне → получено Mac'))}</b><span>${esc(L('local Wi-Fi · no internet', 'местная Wi-Fi · без интернета'))}</span>`,
      correction: `<b>${esc(L('Heard on the Mac', 'Услышано на Mac'))}</b><span>${esc(asrModel)} · ${ev.voice.latency_s ?? '—'} s</span><b>${esc(L('Correction proposed', 'Поправка предложена'))}</b><span>${esc(ev.proposal.engine === 'qwen' ? (qwenModel || 'Qwen') : ev.proposal.engine)} · ${esc(L('checked by a deterministic verifier', 'проверено детерминированным верификатором'))}</span>`,
      readback: `<b>${esc(L('Read-back on the phone', 'Переспрос на телефоне'))}</b><span>${esc(L('fixed template from the verified proposal', 'шаблон из проверенного предложения'))}</span>`,
      decision: `<b>${esc(L('Decision recorded', 'Решение записано'))}</b><span>ClickHouse chDB · op ${ev.approval.op_before} → ${ev.approval.op_after}</span>`,
      handoff: `<b>${esc(L('Checked with the phone’s code', 'Проверено кодом телефона'))}</b><span>Ed25519 · ${esc(L('Phone preview · verified on Mac', 'Предпросмотр телефона · проверено на Mac'))}</span>`,
    }[ch] || '');
    if (ch === 'same') credit(techStrip(), true);
  }
  function paintFor(ch, applied) {
    const sc = state.scene; if (!sc) return; const slot = ev.room.slot;
    const key = applied ? 'after' : ['correction', 'readback', 'decision'].includes(ch) ? 'proposal' : 'before';
    if (state.painted === key) return;
    sc.paint((applied ? state.after : state.before).zones, key === 'proposal' ? { proposed: { [slot]: 1 }, selected: slot } : { selected: slot });
    state.painted = key;
  }
  function counts(c, applied) {
    const row = [['PERSON_INSIDE', L('Person', 'Человек')], ['UNCONFIRMED', L('Recheck', 'Перепроверить')], ['REPORTED_CLEAR', L('Clear', 'Чисто')], ['NO_REPORT', L('No report', 'Нет доклада')]];
    safeFill($('#dmCounts'), row.map(([k, n]) => `<span class="c-${k}${applied && ev.map.counts_before[k] !== c[k] ? ' changed' : ''}"><b>${c[k]}</b>${esc(n)}</span>`).join(''));
  }
  function radioPhone(ch) {
    const rec = ch === 'voice' && state.audio.voice && state.t >= state.audio.voice.at && state.t < state.audio.voice.at + state.audio.voice.dur * 1000;
    const rb = ev.readback || {};
    const body = ch === 'readback'
      ? `<div class="ph-rb"><p class="ph-heard">${esc(L('Heard', 'Услышано'))}: “${esc(ev.voice.transcript || '')}”</p><p class="ph-rbq">${esc(L('Did you mean:', 'Вы имели в виду:'))} <b>${esc(ev.room.name)} · ${esc(L('door locked', 'дверь заперта'))}</b>?</p>
          <div class="ph-yn"><span class="yes on">${esc(L('Yes', 'Да'))}</span><span class="no">${esc(L('Correct it', 'Исправить'))}</span></div>
          <p class="ph-st">${rb.answer === 'yes' ? '✓ ' + esc(L('Answered “Yes” · recorded drill', 'Ответ «Да» · записанное учение')) : esc(L('No answer recorded', 'Ответ не записан'))}</p></div>`
      : `<div class="ph-hold${rec ? ' on' : ''}" id="dmHold">${rec ? esc(L('Release to send', 'Отпустите, чтобы отправить')) : esc(L('Hold to talk', 'Удерживайте и говорите'))}</div><canvas id="dmLvl" width="300" height="40"></canvas>
         <p class="ph-st" id="dmPhSt">${ch === 'radio' ? esc(L('Ready', 'Готово')) : ''}</p>`;
    safeFill($('#dmRadio'), `<p class="dm-tag">${esc(L('iPhone preview · field radio', 'Предпросмотр iPhone · рация'))}</p>
      <div class="ph-head"><b>${esc(L('Radio → coordinator', 'Рация → координатору'))}</b><span>${esc(ev.entrance.identity)} · ${esc(L('own identity from the entrance code', 'своя личность от кода входа'))}</span></div>
      <ul class="ph-net"><li class="ok">${esc(L('Building Wi-Fi connected', 'Wi-Fi здания подключена'))}</li><li>${esc(L('Internet not required · local link active', 'Интернет не нужен · локальная связь'))}</li></ul>
      <p class="ph-room">${esc(L('Room', 'Комната'))}: <b>${esc(ev.room.name)}</b> <small>${esc(L('from the door label (scanned once)', 'с наклейки на двери (один скан)'))}</small></p>${body}
      <p class="dm-src">${esc(ev.mode && ev.mode.no_ml ? L('Recorded drill · SWEEP_NO_ML=1: no speech recognition here — the transcript is the rehearsal script, read by the deterministic rule checker', 'Записанное учение · SWEEP_NO_ML=1: распознавания речи здесь нет — расшифровка взята из сценария, разбор детерминированный') : L('Recorded drill · synthesized sample voice, not a field recording', 'Записанное учение · синтезированный голос, не запись с поля'))}</p>`);
  }
  function level(t) {
    const c = el.querySelector('#dmLvl'); if (!c || !state.peaks) return; const g = c.getContext('2d'), cue = state.audio.voice;
    g.clearRect(0, 0, c.width, c.height); g.fillStyle = '#c81231';
    const pos = cue ? (t - cue.at) / (cue.dur * 1000) : 0, p = state.peaks, n = p.length;
    for (let i = 0; i < 60; i++) { const k = Math.floor((pos - (60 - i) / 300) * n); const v = k >= 0 && k < n ? p[k] : 0; const h = Math.max(2, v * c.height); g.fillRect(i * 5, (c.height - h) / 2, 3, h); }
    const rec = cue && t >= cue.at && t < cue.at + cue.dur * 1000, done = cue && t >= cue.at + cue.dur * 1000;
    const hold = el.querySelector('#dmHold'), stx = el.querySelector('#dmPhSt');
    if (hold) { hold.classList.toggle('on', !!rec); hold.textContent = rec ? L('Release to send', 'Отпустите, чтобы отправить') : L('Hold to talk', 'Удерживайте и говорите'); }
    if (stx) stx.textContent = rec ? L('Recording · microphone on', 'Запись · микрофон включён') : done ? (t < cue.at + cue.dur * 1000 + 900 ? L('Saved on this phone · sending', 'Сохранено на телефоне · отправка') : '✓ ' + L('Received by coordinator', 'Получено координатором')) : L('Hold to talk', 'Удерживайте и говорите');
  }
  function card(ch, applied) {
    const tr = ev.voice.transcript || '', a = ev.proposal.start_cp, b = ev.proposal.end_cp;
    const marked = state.t >= 20500 || ch !== 'correction';             // first the complete original, then the strike/underline
    let html = esc(tr);
    if (marked) {
      const struck = (ev.proposal.quotes || []).slice(0, -1).map((q) => [tr.indexOf(q), q.length]).filter(([i]) => i >= 0);
      const marks = [...struck.map(([i, n]) => [i, i + n, 's']), ...(Number.isInteger(a) ? [[a, b, 'u']] : [])].sort((x, y) => x[0] - y[0]);
      html = ''; let at = 0;
      for (const [x, y, k] of marks) { if (x < at) continue; html += esc(tr.slice(at, x)) + (k === 's' ? `<s>${esc(tr.slice(x, y))}</s>` : `<u>${esc(tr.slice(x, y))}</u>`); at = y; }
      html += esc(tr.slice(at));
    }
    const conf = ch !== 'correction' && ev.readback && ev.readback.answer === 'yes';
    $('#dmCard').className = 'dm-card' + (applied ? ' dm-approved' : '');
    safeFill($('#dmCard'), `<p class="k">${esc(L('Field report', 'Доклад с поля'))} · ${esc(ev.voice.callsign)} · ${esc(new Date(ev.voice.received_at).toLocaleTimeString(lang() === 'ru' ? 'ru-RU' : 'en-GB'))} · ${esc(L('room from door label', 'комната с наклейки'))}</p>
      <h2>Babylon <small>A.1</small></h2><p class="q" lang="en">“${html}”</p>
      ${marked ? `<p class="pr">${esc(L('Proposal', 'Предложение'))}: ${esc(L('No report', 'Нет доклада'))} → <b>${esc(L('Recheck required · door locked', 'Перепроверить · дверь заперта'))}</b></p>` : ''}
      ${conf ? `<p class="sp">✓ ${esc(L('Confirmed by speaker · awaiting coordinator', 'Подтверждено говорящим · ждёт координатора'))}</p>` : ''}
      ${ch === 'decision' ? `<div class="apply-row"><button type="button" class="apply-report fake" id="dmApply" tabindex="-1">${esc(L('Apply to map', 'Применить к карте'))} →</button><span class="actor">${esc(L('Recorded coordinator action', 'Записанное действие координатора'))}</span><i class="dm-pointer" id="dmPtr" aria-hidden="true"></i></div>` : ''}
      ${applied ? `<p class="ok">✓ ${esc(L('Applied by the coordinator', 'Применено координатором'))} · ${esc(ev.approval.at)} · op ${ev.approval.op_before} → ${ev.approval.op_after}</p>` : (ch !== 'decision' ? `<p class="wait">${esc(L('Awaiting review — the map has not changed', 'Ждёт проверки — карта не изменилась'))}</p>` : '')}
      <p class="bravo">${esc(L('Another report', 'Другой доклад'))} · Bravo: “${esc(ev.blanket.text || '')}” → ${esc(L('no room named, 0 room changes', 'комната не названа, 0 изменений'))}</p>`);
  }
  function pointer(t) {
    const p = el.querySelector('#dmPtr'), btn = el.querySelector('#dmApply'); if (!p || !btn) return;
    const k = Math.max(0, Math.min(1, (t - 34600) / 2200));
    p.style.transform = reduced() ? 'translate(0,0)' : `translate(${(1 - k) * 120}px, ${(1 - k) * 60}px)`;
    btn.classList.toggle('pressed', t >= CLICK_AT && t < CLICK_AT + 300);
    if (t >= CLICK_AT && !state.clicked) { state.clicked = true; click(); state.ch = null; }    // re-enter: the receipt arrives, the map changes
    if (t < CLICK_AT) state.clicked = false;
  }
  function responder() {
    const v = ev.signed.verify || {}; const bab = (v.zones || []).find((z) => z.name === ev.room.name);
    const age = v.issued && ev.prepared_t ? Math.max(0, Math.round(ev.prepared_t - v.issued)) : null;
    safeFill($('#dmRx'), `<p class="dm-tag">${esc(L("Responder's iPhone preview · Wi-Fi and cellular off", 'Предпросмотр iPhone спасателя · Wi-Fi и сотовая выкл.'))}</p>
      <p class="rx-step">${esc(L('Prepared earlier while connected → disconnected → scanned the Mac code', 'Подготовлен заранее при связи → отключён → отсканировал код с Mac'))}</p>
      ${v.ok ? `<div class="rx-ok">✓ ${esc(L('Signed map verified', 'Подпись карты проверена'))}</div>` : `<div class="rx-bad">${esc(L('Signature check unavailable', 'Проверка подписи недоступна'))}: ${esc(v.detail || '')}</div>`}
      ${miniMap()}
      ${bab ? `<div class="rx-room"><b>Babylon <small>A.1</small></b><span>${esc(L('Recheck required', 'Перепроверить'))}${bab.locked ? ' · ' + esc(L('door locked', 'дверь заперта')) : ''}</span></div>` : ''}
      <p class="rx-meta">${esc(L('Revision', 'Ревизия'))} ${esc(String(v.op_rev ?? ev.signed.op_rev))} · ${esc(L('39 rooms', '39 комнат'))} · ${esc(L('age', 'возраст'))} ${age != null ? Math.floor(age / 60) + ':' + String(age % 60).padStart(2, '0') : '—'} · ${esc(L('issuer: this Mac', 'издатель: этот Mac'))}</p>
      <p class="dm-src">${esc(L('Phone preview · verified on Mac with the phone’s verifier code (floor.js) at', 'Предпросмотр телефона · проверено на Mac кодом телефона (floor.js) в'))} ${esc(v.checked_at || '—')} · ${esc(L('not a physical iPhone scan', 'это не скан настоящим iPhone'))}</p>`);
  }
  function closing() {
    safeFill($('#dmEnd'), `<p class="end-line">${esc(CAP.same[lang() === 'ru' ? 1 : 0])}</p>
      <div class="end-acts"><button type="button" id="dmTry" class="action-red">${esc(L('Try the radio', 'Попробовать рацию'))}</button><button type="button" id="dmExplore" class="action-paper">${esc(L('Explore the evidence', 'Посмотреть доказательства'))}</button><button type="button" id="dmBack" class="action-paper">${esc(L('Back to my incident', 'Назад к моему инциденту'))}</button></div>
      <p class="end-modes">${esc(L('Same floor, other incident types: earthquake, air alert, blackout, routine drill — switch the mode in the console.', 'Тот же этаж, другие типы ЧС: землетрясение, воздушная тревога, отключение света, плановое учение — режим выбирается в пульте.'))}</p><div id="dmTryOut"></div>`);
    $('#dmBack').onclick = exit; $('#dmExplore').onclick = explore;
    $('#dmTry').onclick = async () => {
      pause();
      try {
        const tok = await ctx.api('/api/demo/radio-link', { method: 'POST', body: JSON.stringify({ session_uuid: ev.session_uuid }) });
        const su = await ctx.api('/api/setup').catch(() => ({}));
        const base = (su.receiver_url || '').replace(/\/receive$/, '');
        const url = base ? `${base}/ptt#t=${tok.token}` : null;
        safeFill($('#dmTryOut'), su.problem ? `<p class="warn">${esc(L('Phones cannot connect yet.', 'Телефоны пока не подключатся.'))} ${esc(su.action || '')}</p>` : '');
        safeAppend($('#dmTryOut'), url ? `${qrSvg(url, 'dm-try-qr')}<p>${esc(L('Scan with the iPhone Camera on this Wi-Fi. This link belongs to the drill incident only and expires in 30 minutes.', 'Сканируйте камерой iPhone в этой Wi-Fi. Ссылка только для учебного инцидента и действует 30 минут.'))}</p>` : `<p>${esc(L('No phone address on this network.', 'Нет адреса для телефона в этой сети.'))}</p>`);
      } catch (e) { $('#dmTryOut').textContent = e.message; }
    };
  }
  function explore() { pause(); window.open(`/atlas/evidence.html?session=${encodeURIComponent(ev.session_uuid)}&report=${encodeURIComponent(ev.voice.report_id)}&lang=${lang()}`, '_blank', 'noopener'); }
  function labels() {                                           // a few legible room names over the model (follow the camera)
    const sc = state.scene, box = $('#dmLabels'); if (!sc || !box) return;
    const want = ['Babylon', 'Makers Space', 'Houston', 'Garden Main'];
    const zs = state.manifest.zones.filter((z) => want.some((w) => z.name.startsWith(w)));
    const after = state.painted === 'after' ? state.after : state.before;
    safeFill(box, zs.map((z) => { const a = sc.anchor(z.slot); if (!a || !a.vis) return ''; const zz = after.zones[z.slot] || {};
      const cls = zz.inspection === 'PERSON_INSIDE' ? 'p' : zz.inspection === 'UNCONFIRMED' ? 'r' : zz.inspection === 'REPORTED_CLEAR' ? 'c' : '';
      const [nm, code] = z.name.split(/ (?=[A-Z]\.\d)/); return `<span class="dl ${cls}" style="left:${a.x.toFixed(0)}px;top:${a.y.toFixed(0)}px"><b>${esc(nm)}</b>${code ? `<small>${esc(code)}</small>` : ''}</span>`; }).join(''));
  }
  function miniMap() {                                          // the responder's floor drawn from the verified snapshot (rooms with a state)
    const g = state.geo || {}, zones = state.manifest.zones; const v = ev.signed.verify || {}; const flagged = new Map((v.zones || []).map((z) => [z.name, z]));
    const poly = (z) => (g.rooms && g.rooms[z.id]) || (z.rect ? [[z.rect[0], z.rect[1]], [z.rect[0] + z.rect[2], z.rect[1]], [z.rect[0] + z.rect[2], z.rect[1] + z.rect[3]], [z.rect[0], z.rect[1] + z.rect[3]]] : []);
    const pts = zones.flatMap(poly).concat(g.site || []); if (!pts.length) return '';
    const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
    const col = (f) => !f ? '#eef2f7' : f.insp === 'PERSON_INSIDE' ? '#fecdd3' : f.insp === 'UNCONFIRMED' ? '#fde4b8' : f.insp === 'REPORTED_CLEAR' ? '#cdeedb' : (f.smoke || f.locked) ? '#fde4b8' : '#eef2f7';
    const shapes = zones.map((z) => { const f = flagged.get(z.name); const p = poly(z); if (!p.length) return ''; return `<polygon points="${p.map((q) => q.join(',')).join(' ')}" fill="${col(f)}" stroke="#94a3b8" stroke-width="0.25"/>`; }).join('');
    const tags = zones.filter((z) => flagged.has(z.name)).map((z) => { const p = poly(z); const cx = p.reduce((a, q) => a + q[0], 0) / p.length, cy = p.reduce((a, q) => a + q[1], 0) / p.length; return `<text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" font-size="2.2" font-weight="700" fill="#0f172a">${esc(z.name.split(' ')[0])}</text>`; }).join('');
    return `<svg class="rx-mini" viewBox="${x0 - 1} ${y0 - 1} ${x1 - x0 + 2} ${y1 - y0 + 2}" role="img" aria-label="${esc(L('Verified floor on the phone', 'Проверенный этаж на телефоне'))}">${g.site ? `<polygon points="${g.site.map((q) => q.join(',')).join(' ')}" fill="#f8fafc" stroke="#64748b" stroke-width="0.4"/>` : ''}${shapes}${tags}</svg>`;
  }
  function techStrip() {
    const h = health || {}; const on = (x) => x && x.state === 'ready';
    const it = [['🎙 MLX Whisper', on(h.Whisper) ? L('ran in this drill', 'работал в этом учении') : L('off', 'выкл.'), on(h.Whisper)], ['🧠 ' + (qwenModel || 'Qwen'), ev.proposal.engine === 'qwen' ? L('ran in this drill', 'работал в этом учении') : L('not used', 'не использовался'), ev.proposal.engine === 'qwen'],
      ['🧪 Distil Labs', L('training planned', 'обучение запланировано'), false], ['🗄 ClickHouse chDB', L('journal op', 'журнал op') + ` ${ev.approval.op_before}→${ev.approval.op_after}`, true],
      ['🔊 Gradium Phonon', ev.narration && ev.narration.available ? L('narration rendered here', 'озвучка синтезирована здесь') : L('captions only', 'только субтитры'), !!(ev.narration && ev.narration.available)],
      ['🔐 Ed25519', ev.signed.verify && ev.signed.verify.ok ? L('signature verified', 'подпись проверена') : L('not verified', 'не проверена'), !!(ev.signed.verify && ev.signed.verify.ok)],
      ['🛡 Aikido', h.Aikido && h.Aikido.state === 'verified' ? `${L('scan', 'скан')}: ${h.Aikido.open_issues} ${L('open', 'открыто')} · 29/29` : h.Aikido && h.Aikido.state === 'report' ? L('report on file · 29/29', 'отчёт получен · 29/29') : h.Aikido && h.Aikido.state === 'remediated' ? `${h.Aikido.before.groups} ${L('groups fixed · re-scan pending', 'групп исправлено · ждёт пересканирования')}` : L('no report yet · own checks 29/29', 'отчёта пока нет · свои проверки 29/29'), !!(h.Aikido && ((h.Aikido.state === 'verified' && h.Aikido.open_issues === 0) || h.Aikido.state === 'report'))], ['✦ Gemini 3 Flash', L('Day-0 plan import & post-drill review · 0 cloud calls during the incident', 'импорт плана и разбор после учения · 0 облачных вызовов во время инцидента'), false], ['◇ F13', L('vector floor schematic (.svg)', 'векторная схема этажа (.svg)'), false]];
    return `<div class="dm-tech">${it.map(([n, s2, ok]) => `<span class="${ok ? 'on' : 'plan'}"><b>${esc(n)}</b><small>${esc(s2)}</small></span>`).join('')}</div>`;
  }
  function lead() {
    const sc = state.scene, svg = $('#dmLead'), cardEl = $('#dmCard');
    if (!sc || cardEl.hidden || el.classList.contains('split')) { svg.replaceChildren(); return; }
    const a = sc.anchor(ev.room.slot); const sr = $('#dmStage').getBoundingClientRect(), cr = cardEl.getBoundingClientRect(), mr = svg.getBoundingClientRect();
    if (!a || !a.vis || cr.left - mr.left > mr.width + 40) { svg.replaceChildren(); return; }
    const x1 = sr.left - mr.left + a.x, y1 = sr.top - mr.top + a.y, x2 = Math.min(mr.width - 2, cr.left - mr.left), y2 = cr.top - mr.top + 60;
    safeFill(svg, `<path d="M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}" fill="none" stroke="#c81231" stroke-width="1.2"/><circle cx="${x1}" cy="${y1}" r="4" fill="#c81231"/>`);
  }
  function click() {
    if (state.muted) return;
    try { const ac = state.ac || (state.ac = new (window.AudioContext || window.webkitAudioContext)()); const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.value = 520; g.gain.setValueAtTime(0.08, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.09); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.1); state.log.push({ t: Math.round(state.t), ev: 'cue', src: 'commit-click' }); } catch { /* optional */ }
  }
  async function loadMedia(evr) {
    try {                                                                 // the original drill clip and its real level trace
      const res = await fetch(SweepDOM.apiPath(evr.voice.audio_url), { redirect: 'error', credentials: 'same-origin' }); const buf = await res.arrayBuffer();   // this Mac's own /api/ only
      const elA = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))); elA.preload = 'auto';
      const dv = new DataView(buf); const n = (buf.byteLength - 44) >> 1; const step = Math.max(1, Math.floor(n / 300)); const peaks = [];
      for (let i = 0; i < 300; i++) { let m = 0; for (let j = i * step; j < Math.min(n, (i + 1) * step); j++) m = Math.max(m, Math.abs(dv.getInt16(44 + j * 2, true))); peaks.push(Math.min(1, (m / 32768) * 1.6)); }
      state.peaks = peaks; state.audio.voice = { key: 'voice', el: elA, at: VOICE_AT, dur: n / 16000 };
    } catch { /* captions carry the words */ }
    if (lang() === 'ru') { state.narration = 'ru-captions-only'; return; }   // English narration only; RU keeps the English original clip + RU captions
    const lines = (evr.narration && evr.narration.available && evr.narration.lines) || {};
    await Promise.all(Object.entries(lines).map(async ([k, v]) => {
      for (let i = 0; i < 40 && !state.destroyed; i++) {
        let path; try { path = SweepDOM.apiPath(v.url); } catch { break; }      // narration clips only from this Mac's /api/
        const r = await fetch(path, { cache: 'no-store', redirect: 'error', credentials: 'same-origin' }).catch(() => null);
        if (r && r.status === 200) { const b = await r.blob(); const a = new Audio(URL.createObjectURL(b)); await new Promise((res) => { a.onloadedmetadata = res; a.onerror = res; setTimeout(res, 1500); }); state.audio['n-' + k] = { key: 'n-' + k, el: a, at: CUE[k], dur: a.duration && isFinite(a.duration) ? a.duration : 99 }; return; }
        await new Promise((res) => setTimeout(res, 500));
      }
    }));
    // fit check from measured durations: a narration that would reach the next spoken source (minus 250 ms) is dropped to captions
    const all = Object.values(state.audio).sort((x, y) => x.at - y.at);
    for (let i = 0; i < all.length; i++) {
      const a = all[i], next = all[i + 1], end = a.at + a.dur * 1000;
      if (a.key !== 'voice' && ((next && end > next.at - GAP) || end > DUR)) { a.dropped = true; state.log.push({ t: 0, ev: 'dropped', src: a.key, end: Math.round(end), next: next && next.key }); }
    }
    state.cues = all.map((a) => ({ src: a.key, at: a.at, dur_s: +a.dur.toFixed(2), dropped: !!a.dropped }));
  }
  function wireExit() {
    const ex = el.querySelector('#dmExit'); if (ex) ex.onclick = exit;
    el.addEventListener('keydown', (e) => { if (e.key === ' ' && e.target === el) { e.preventDefault(); state.playing ? pause() : play(); } });
    state.onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); exit(); } };
    document.addEventListener('keydown', state.onKey, true);
    el.tabIndex = -1; el.focus();
  }
  function exit() {
    if (state.destroyed) return; state.destroyed = true; state.playing = false; cancelAnimationFrame(state.raf);
    stopAudio(); timers.forEach(clearTimeout); timers.clear();
    Object.values(state.audio).forEach((a) => { try { a.el.pause(); a.el.removeAttribute('src'); a.el.load(); } catch { /* */ } });
    try { state.ac && state.ac.close(); } catch { /* */ }
    if (state.scene) state.scene.destroy();
    document.removeEventListener('visibilitychange', onVis); document.removeEventListener('keydown', state.onKey, true);
    el.remove(); document.body.classList.remove('demo-open');
    state.log.push({ t: Math.round(state.t), ev: 'exit' });
    if (prevFocus && prevFocus.isConnected) prevFocus.focus();
  }
}
