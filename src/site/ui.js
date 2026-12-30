/* Corvy — Lo que se usa en la página: elegir producto en la portada, fichas, carrito, recomendador, reservas, despacho. Sin librerías. */
(() => {
  const $ = (q, el = document) => [...el.querySelectorAll(q)];
  const one = (q, el = document) => el.querySelector(q);
  const move = document.documentElement.classList.contains('move');
  const money = (n) => `$${n.toLocaleString('es-CL')}`;
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const data = JSON.parse(one('#tienda')?.textContent || '{}');
  const products = data.products || {};
  const wa = (text) => `https://wa.me/${data.wa}?text=${encodeURIComponent(text)}`;

  // Ventanas: se cierran con Escape, con la X o tocando afuera.
  const open = (d) => { if (d && !d.open) { d.showModal(); document.documentElement.classList.add('held'); } };
  $('dialog').forEach((d) => {
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
    d.addEventListener('close', () => { if (!one('dialog[open]')) document.documentElement.classList.remove('held'); });
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open-id]');
    if (b) { const old = b.closest('dialog'); if (old) old.close(); open(document.getElementById(b.dataset.openId)); }
    const link = e.target.closest('dialog a[href^="#"]');
    if (link) link.closest('dialog').close();
  });

  // Carrito: una sola lista para toda la página, guardada solo en el equipo de quien compra.
  const KEY = `carrito-${data.key || ''}`;
  let cart = [];
  let zone = '';
  try { const s = JSON.parse(localStorage.getItem(KEY)); cart = s.cart.filter((x) => products[x.id] && (!x.opt || products[x.id].options.some((o) => o[0] === x.opt))); zone = data.zones?.some((z) => z[0] === s.zone) ? s.zone : ''; } catch { /* primera visita */ }
  const priceOf = (x) => { const p = products[x.id]; return x.opt ? p.options.find((o) => o[0] === x.opt)[1] : p.price; };
  const label = (x) => products[x.id].title + (x.opt ? `, ${x.opt}` : '');
  const change = (id, opt, k) => {
    const got = cart.find((x) => x.id === id && x.opt === opt);
    if (got) got.n = Math.min(99, got.n + k); else if (k > 0) cart.push({ id, opt, n: k });
    cart = cart.filter((x) => x.n > 0);
    draw();
  };
  const message = () => {
    const sum = cart.reduce((s, x) => s + x.n * priceOf(x), 0);
    const z = data.zones?.find((y) => y[0] === zone);
    return ['Hola, quiero pedir:', ...cart.map((x) => `${x.n} × ${label(x)} (${money(x.n * priceOf(x))})`), ...(z ? [`Despacho a ${z[0]}: ${z[1] ? money(z[1]) : z[3] || 'sin costo'}`] : []), `Total: ${money(sum + (z?.[1] || 0))}`].join('\n');
  };
  const stepper = (x) => { const q = make('div', 'qty'); const [a, o, b] = [make('button', '', '−'), make('output', '', x.n), make('button', '', '+')]; a.type = b.type = 'button'; a.setAttribute('aria-label', `Quitar ${label(x)}`); b.setAttribute('aria-label', `Agregar ${label(x)}`); a.onclick = () => change(x.id, x.opt, -1); b.onclick = () => change(x.id, x.opt, 1); q.append(a, o, b); return q; };
  function draw() {
    try { localStorage.setItem(KEY, JSON.stringify({ cart, zone })); } catch { /* modo privado */ }
    const count = cart.reduce((s, x) => s + x.n, 0);
    const z = data.zones?.find((y) => y[0] === zone);
    const total = cart.reduce((s, x) => s + x.n * priceOf(x), 0) + (count && z ? z[1] : 0);
    $('[data-count]').forEach((e) => { e.textContent = count; e.hidden = !count; });
    $('[data-lines-cart]').forEach((ul) => {
      if (!count) return ul.replaceChildren(make('li', 'none', 'Todavía no eliges nada. Lo que agregues aparece aquí.'));
      ul.replaceChildren(...cart.map((x) => { const li = make('li'); const p = products[x.id]; if (p.img) { const i = make('img'); i.src = p.img; i.alt = ''; li.append(i); } const t = make('div'); t.append(make('b', '', p.title), make('small', '', [x.opt, money(priceOf(x))].filter(Boolean).join(' · '))); li.append(t, stepper(x)); return li; }));
      return 0;
    });
    $('[data-total]').forEach((e) => { e.textContent = money(total); });
    $('[data-send]').forEach((a) => { a.href = count ? wa(message()) : '#'; a.classList.toggle('off', !count); a.setAttribute('aria-disabled', !count); });
    $('.order li[data-id]').forEach((li) => { const n = cart.filter((x) => x.id === li.dataset.id).reduce((s, x) => s + x.n, 0); one('output', li).textContent = n; one('button', li).disabled = !n; li.classList.toggle('on', n > 0); });
    $('[data-zone-select]').forEach((s) => { s.value = zone; });
    $('.zones button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.zone === zone));
    $('.zones .answer').forEach((a) => { a.classList.toggle('yes', !!z); if (z) { one('strong', a).textContent = z[1] ? money(z[1]) : z[3] || 'Sin costo'; one('p', a).textContent = `${z[0]}. ${z[2]}`; } });
  }
  $('[data-send]').forEach((a) => a.addEventListener('click', (e) => { if (!cart.length) e.preventDefault(); }));
  $('.order li[data-id]').forEach((li) => { const [a, b] = $('button', li); a.onclick = () => change(li.dataset.id, '', -1); b.onclick = () => change(li.dataset.id, '', 1); });
  const setZone = (z) => { zone = z; draw(); };
  $('[data-zone-select]').forEach((s) => s.addEventListener('change', () => setZone(s.value)));
  $('.zones button').forEach((b) => b.addEventListener('click', () => setZone(b.dataset.zone)));

  // El producto vuela al carrito: se ve que quedó agregado y dónde está.
  const fly = (from) => {
    const to = $('[data-cart]').find((b) => b.offsetWidth);
    if (!to) return;
    const end = to.getBoundingClientRect();
    if (move && from) {
      const r = from.getBoundingClientRect();
      const c = from.cloneNode();
      c.removeAttribute('srcset');
      c.className = 'flying';
      c.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
      (from.closest('dialog') || document.body).append(c);
      const k = 40 / r.width;
      c.animate([{ transform: 'none' }, { transform: `translate(${(end.left - r.left) * 0.45}px,${(end.top - r.top) * 0.5 - 90}px) scale(.55) rotate(-14deg)`, offset: 0.45 }, { transform: `translate(${end.left - r.left}px,${end.top - r.top}px) scale(${k}) rotate(10deg)`, opacity: 0.4 }], { duration: 720, easing: 'cubic-bezier(.4,0,.3,1)' }).onfinish = () => c.remove();
    }
    to.classList.remove('bump');
    void to.offsetWidth;
    to.classList.add('bump');
  };
  const say = one('[data-say]');
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    const id = b.dataset.add;
    const sheet = b.closest('.sheet');
    const opt = sheet ? one('.opts input:checked', sheet)?.value || '' : products[id].options?.[0]?.[0] || '';
    const n = sheet ? Number(one('.count output', sheet).textContent) : 1;
    change(id, opt, n);
    fly(sheet ? one('.sheet-pic img', sheet) : one('img', b.closest('li,.pick,.found') || b) || one('.s-hero .turn.now img'));
    if (say) say.textContent = `${products[id].title} agregado al pedido.`;
    if (sheet) { const old = b.textContent; b.firstChild.textContent = 'Agregado'; setTimeout(() => { sheet.close(); b.firstChild.textContent = old; }, move ? 760 : 300); }
  });
  $('.sheet').forEach((d) => {
    const p = products[d.dataset.id];
    const out = one('.count output', d);
    const show = () => { const o = one('.opts input:checked', d)?.value; const each = o ? p.options.find((x) => x[0] === o)[1] : p.price; const el = one('[data-sheet-price]', d); if (el && each) el.textContent = money(each * Number(out?.textContent || 1)); };
    $('.opts input', d).forEach((i) => i.addEventListener('change', show));
    $('.count button', d).forEach((b, i) => { b.onclick = () => { out.textContent = Math.min(99, Math.max(1, Number(out.textContent) + (i ? 1 : -1))); show(); }; });
    const main = one('.sheet-pic img', d);
    $('.thumbs button', d).forEach((b) => { b.onclick = () => { main.removeAttribute('srcset'); main.src = b.dataset.src; main.classList.toggle('cut', b.dataset.cut === '1'); $('.thumbs button', d).forEach((x) => x.setAttribute('aria-pressed', x === b)); if (move) main.animate([{ opacity: 0, transform: 'scale(1.06)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'ease-out' }); }; });
  });

  // Portada con productos: flechas, miniaturas, teclado o deslizando.
  const hero = one('.h-slides');
  if (hero) {
    const turns = $('.turn', hero);
    const picks = $('.pick', hero);
    const thumbs = $('.reel button[data-i]', hero);
    const word = one('.word', hero);
    const names = turns.map((t) => t.dataset.word);
    const themes = turns.map((t) => `t-${t.dataset.theme}`);
    let at = 0;
    const go = (to) => {
      const n = (to + turns.length) % turns.length;
      if (n === at) return;
      const dir = to > at ? 1 : -1;
      hero.style.setProperty('--dir', dir);
      turns.forEach((t, i) => { t.classList.toggle('gone', i === at); t.classList.toggle('now', i === n); if (i === n && move) { t.style.transition = 'none'; t.classList.add('ready'); void t.offsetWidth; t.style.transition = ''; t.classList.remove('ready'); } });
      picks.forEach((p, i) => { p.hidden = i !== n; });
      thumbs.forEach((b, i) => b.setAttribute('aria-pressed', i === n));
      hero.classList.remove(...themes);
      hero.classList.add(themes[n]);
      word.replaceChildren(...[...names[n]].map((c, i) => { const s = make('i', '', c); s.style.setProperty('--i', i); return s; }));
      const anim = $('i', word);
      anim.forEach((i) => { i.style.animation = 'none'; });
      at = n;
      dispatchEvent(new Event('resize'));
      anim.forEach((i) => { i.style.animation = ''; });
    };
    $('[data-go]', hero).forEach((b) => b.addEventListener('click', () => go(at + Number(b.dataset.go))));
    thumbs.forEach((b, i) => b.addEventListener('click', () => go(i)));
    hero.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') go(at + 1); if (e.key === 'ArrowLeft') go(at - 1); });
    let x0 = null;
    const stage = one('.pin', hero);
    stage.addEventListener('pointerdown', (e) => { if (!e.target.closest('button,a')) x0 = [e.clientX, e.clientY]; });
    addEventListener('pointerup', (e) => { if (x0 && Math.abs(e.clientX - x0[0]) > 45 && Math.abs(e.clientX - x0[0]) > Math.abs(e.clientY - x0[1])) go(at + (e.clientX < x0[0] ? 1 : -1)); x0 = null; });
    addEventListener('pointercancel', () => { x0 = null; });
  }

  // Carruseles: se arrastran con el mouse, se deslizan con el dedo y avanzan con las flechas.
  $('.slider').forEach((box) => {
    const track = one('.track', box);
    const [prev, next] = $('.arrows button', box);
    const bar = one('.gauge i', box);
    const step = () => { const [a, b] = track.children; return b ? b.offsetLeft - a.offsetLeft : track.clientWidth; };
    const update = () => { const max = track.scrollWidth - track.clientWidth; const p = max > 2 ? track.scrollLeft / max : 0; bar.style.width = `${Math.min(100, (100 * track.clientWidth) / track.scrollWidth)}%`; bar.style.left = `${p * (100 - (100 * track.clientWidth) / track.scrollWidth)}%`; prev.disabled = track.scrollLeft < 4; next.disabled = track.scrollLeft > max - 4; one('.arrows', box).hidden = max <= 2; };
    const by = (k) => track.scrollBy({ left: k * step(), behavior: move ? 'smooth' : 'auto' });
    prev.onclick = () => by(-1);
    next.onclick = () => by(1);
    track.addEventListener('scroll', update, { passive: true });
    addEventListener('resize', update);
    let from = null;
    let moved = 0;
    track.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && !e.button) { from = [e.clientX, track.scrollLeft]; moved = 0; } });
    addEventListener('pointermove', (e) => { if (!from) return; moved = Math.abs(e.clientX - from[0]); if (moved > 5) { track.classList.add('drag'); track.scrollLeft = from[1] - (e.clientX - from[0]); } });
    addEventListener('pointerup', (e) => { if (!from) return; const d = e.clientX - from[0]; const start = from[1]; from = null; track.classList.remove('drag'); if (moved > 5) track.scrollTo({ left: Math.round((start - d * 1.6) / step()) * step(), behavior: move ? 'smooth' : 'auto' }); });
    track.addEventListener('click', (e) => { if (moved > 5) { e.preventDefault(); e.stopPropagation(); moved = 0; } }, true);
    track.addEventListener('dragstart', (e) => e.preventDefault());
    update();
    addEventListener('load', update);
  });

  // Pestañas y puntos sobre una foto: un tema a la vez.
  const group = (box, buttons, panels) => {
    const pick = (n, focus) => { buttons.forEach((b, i) => { b.setAttribute('aria-selected', i === n); b.tabIndex = i === n ? 0 : -1; }); panels.forEach((p, i) => { p.hidden = i !== n; }); box.style.setProperty('--at', n); if (focus) buttons[n].focus(); };
    buttons.forEach((b, i) => { b.onclick = () => pick(i); b.onkeydown = (e) => { const k = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (k) { e.preventDefault(); pick((i + k + buttons.length) % buttons.length, true); } }; });
    pick(0);
  };
  $('.tabs,.spots').forEach((b) => group(b, $('[role=tab]', b), $('[role=tabpanel]', b)));

  // Recomendador: una pregunta a la vez y al final un producto con su porqué.
  $('.finder').forEach((box) => {
    const steps = $('fieldset', box);
    const found = one('.found', box);
    const back = one('.back', box);
    let picked = [];
    const show = () => {
      const n = picked.length;
      steps.forEach((f, i) => { f.hidden = i !== n; });
      one('.gauge i', box).style.width = `${(100 * n) / steps.length}%`;
      back.hidden = !n;
      back.textContent = n === steps.length ? 'Empezar de nuevo' : 'Volver';
      found.hidden = n !== steps.length;
      if (n !== steps.length) return;
      const score = {};
      picked.flatMap((p) => p.to).forEach((id) => { score[id] = (score[id] || 0) + 1; });
      const id = Object.keys(products).filter((k) => score[k]).sort((a, b) => score[b] - score[a])[0];
      if (!id) return;
      const p = products[id];
      const pic = one('.found-pic', found);
      pic.replaceChildren();
      if (p.img) { const i = make('img'); i.src = p.img; i.alt = p.title; pic.append(i); }
      one('h3', found).textContent = p.title;
      one('.why', found).textContent = `Porque elegiste ${picked.map((x) => x.text.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' y $1')}.`;
      one('.about', found).textContent = p.text || '';
      const [see, add] = $('.actions button', found);
      see.hidden = !p.sheet;
      see.dataset.openId = `ficha-${id}`;
      add.hidden = !p.price && !p.options;
      add.dataset.add = id;
    };
    steps.forEach((f) => $('button', f).forEach((b) => { b.onclick = () => { picked.push({ text: b.dataset.text, to: b.dataset.to.split(' ') }); show(); const h = one('legend', steps[picked.length] || found) || one('h3', found); h.tabIndex = -1; h.focus({ preventScroll: true }); }; }));
    back.onclick = () => { picked = picked.length === steps.length ? [] : picked.slice(0, -1); show(); };
    show();
  });

  // Reserva: los días y horas salen del horario del negocio, con la hora de Chile. La confirma una persona.
  $('.booking').forEach((box) => {
    const hours = JSON.parse(box.dataset.hours);
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
    const [days, times] = [one('.days', box), one('.times', box)];
    const send = one('.btn', box);
    const h = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
    let day = null;
    let time = null;
    const service = () => one('.what input:checked', box);
    const slots = (d) => { const long = Number(service().dataset.minutes); const out = []; for (const [k, a, b] of hours) if (k === d.getDay()) for (let m = a; m + long <= b; m += long) if (d.toDateString() !== now.toDateString() || m > now.getHours() * 60 + now.getMinutes() + 60) out.push(m); return out.sort((x, y) => x - y); };
    const press = (list, b) => $('button', list).forEach((x) => x.setAttribute('aria-pressed', x === b));
    const sum = () => {
      const s = service();
      const ready = day && time !== null;
      const when = day ? day.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
      one('.when', box).textContent = ready ? `${s.value}, ${when} a las ${h(time)}` : day ? 'Elige una hora' : 'Elige un día';
      send.classList.toggle('off', !ready);
      send.setAttribute('aria-disabled', !ready);
      send.href = ready ? wa(`Hola, quiero reservar: ${s.value}, ${when} a las ${h(time)}.`) : '#';
    };
    const drawTimes = () => { time = null; times.replaceChildren(...(day ? slots(day) : []).map((m) => { const b = make('button', '', h(m)); b.type = 'button'; b.setAttribute('aria-pressed', false); b.onclick = () => { time = m; press(times, b); sum(); }; return b; })); sum(); };
    const drawDays = () => {
      const old = day?.toDateString();
      day = null;
      const list = [];
      for (let i = 0; i < 28 && list.length < 10; i++) { const d = new Date(now); d.setDate(d.getDate() + i); if (slots(d).length) list.push(d); }
      days.replaceChildren(...list.map((d) => { const b = make('button'); b.type = 'button'; b.append(make('small', '', d.toLocaleDateString('es-CL', { weekday: 'short' }).replace('.', '')), make('b', '', d.getDate()), make('small', '', d.toLocaleDateString('es-CL', { month: 'short' }).replace('.', ''))); const on = d.toDateString() === old || (!list.some((y) => y.toDateString() === old) && d === list[0]); if (on) day = d; b.setAttribute('aria-pressed', on); b.onclick = () => { day = d; press(days, b); drawTimes(); }; return b; }));
      drawTimes();
    };
    $('.what input', box).forEach((i) => i.addEventListener('change', drawDays));
    send.addEventListener('click', (e) => { if (send.classList.contains('off')) e.preventDefault(); });
    drawDays();
  });

  // Galería ampliada.
  const zoom = one('.zoom');
  if (zoom) {
    const all = $('[data-zoom]');
    let at = 0;
    const show = (n) => { at = (n + all.length) % all.length; const i = one('img', zoom); i.src = all[at].dataset.zoom; i.alt = one('img', all[at]).alt; one('.where', zoom).textContent = `${at + 1} de ${all.length}`; if (move) i.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'ease-out' }); };
    all.forEach((b, i) => { b.onclick = () => { show(i); open(zoom); }; });
    $('[data-turn]', zoom).forEach((b) => { b.onclick = () => show(at + Number(b.dataset.turn)); });
    zoom.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') show(at + 1); if (e.key === 'ArrowLeft') show(at - 1); });
  }
  if (Object.keys(products).length || data.zones) draw();
})();
