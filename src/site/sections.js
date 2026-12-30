/** Corvy — HTML de cada sección de la web. Todo texto del guion se escapa; *palabra* se destaca. Autotest: node src/site/sections.js */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rich = (s) => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>').replace(/\n/g, '<br>');
const plain = (s) => String(s ?? '').replace(/\*/g, '');
const paras = (s) => String(s || '').split(/\n\s*\n/).filter(Boolean).map((p) => `<p>${rich(p.trim())}</p>`).join('');

const digits = (n) => String(n || '').replace(/\D/g, '');
/** Un celular chileno sin código de país (9 dígitos) lleva 56; los demás se respetan. */
const waNumber = (n) => { const d = digits(n).replace(/^00/, ''); return /^9\d{8}$/.test(d) ? `56${d}` : d; };
const waLink = (b, text) => (b.whatsapp ? `https://wa.me/${waNumber(b.whatsapp)}?text=${encodeURIComponent(text)}` : '');
const telLink = (n) => `tel:${/^\s*\+/.test(n) ? '+' : ''}${digits(n)}`;
const amount = (p) => { const d = /^\s*\$?\s*\d[\d.]*\s*$/.test(p || '') ? Number(digits(p)) : 0; return d || 0; };

/** A dónde llevan los botones: lo indicado, o el mejor contacto que tenga la marca. */
function target(site, link, text) {
  if (link) return /^(?:https?:\/\/|#|mailto:|tel:)/i.test(link) ? link : `#${link}`;
  const b = site.brand;
  return waLink(b, text || site.message) || (b.phone ? telLink(b.phone) : b.email ? `mailto:${b.email}` : site.sections.some((s) => s.type === 'contact') ? `#${site.sections.find((s) => s.type === 'contact').id}` : '');
}
const button = (site, label, link, text, cls = '') => { const href = target(site, link, text); return href ? `<a class="btn ${cls}" href="${esc(href)}"${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ''}><span>${esc(label)}</span></a>` : ''; };

/** media: { kind: 'image'|'spin'|'video'|'cut'|'sequence', src, small, still, w, h, alt } preparado por site.js */
function media(m, { first = false, sizes = '(min-width: 800px) 50vw, 100vw' } = {}) {
  if (!m) return '';
  const size = `width="${m.w}" height="${m.h}"`;
  const load = first ? 'fetchpriority="high"' : 'loading="lazy"';
  if (m.kind === 'video') return `<video src="${esc(m.src)}" poster="${esc(m.still)}" ${size} autoplay muted loop playsinline aria-label="${esc(m.alt)}"></video>`;
  if (m.kind === 'spin') return `<picture class="spin"><source srcset="${esc(m.still)}" media="(prefers-reduced-motion: reduce)"><img src="${esc(m.src)}" ${size} alt="${esc(m.alt)}" ${load}></picture>`;
  if (m.kind === 'sequence') return `<img class="seq" src="${esc(m.src)}" data-seq="${esc(m.dir)}" data-n="${m.frames}" ${size} alt="${esc(m.alt)}" ${load}>`;
  return `<img${m.kind === 'cut' ? ' class="cut"' : ''} src="${esc(m.src)}"${m.small ? ` srcset="${esc(m.small)} 720w, ${esc(m.src)} ${m.w}w" sizes="${sizes}"` : ''} ${size} alt="${esc(m.alt)}" ${load}>`;
}
const ARROW = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>';
/** Nombre de menú cuando el título de la sección es largo. */
const SHORT = { services: 'Servicios', catalog: 'Catálogo', slider: 'Destacados', prices: 'Precios', order: 'Pedido', finder: 'Encuentra el tuyo', booking: 'Reservar', zones: 'Despacho', tabs: 'Detalles', spots: 'De cerca', compare: 'Resultados', steps: 'Cómo funciona', about: 'Nosotros', gallery: 'Galería', video: 'Video', faq: 'Preguntas', reviews: 'Opiniones', contact: 'Contacto' };
const head = (s) => (s.title ? `<header class="head"><h2 data-lines>${rich(s.title)}</h2>${s.type !== 'about' && s.text ? `<p data-r>${rich(s.text)}</p>` : ''}</header>` : '');
const price = (p) => (p ? `<span class="price">${esc(p)}</span>` : '');

/** Un elemento con ficha se abre; uno con precio se agrega al pedido; el resto lleva a conversar. */
const hasSheet = (x) => Boolean(x.detail || x.facts || x.options || x.photos);
const optionsOf = (x) => (x.options || []).map((o) => { const [n, v] = o.split('='); return [n.trim(), amount(v)]; });
const buyable = (site, x) => Boolean(site.brand.whatsapp && (amount(x.price) || optionsOf(x).some((o) => o[1])));
const priceText = (x) => x.price || (x.options ? `Desde $${Math.min(...optionsOf(x).map((o) => o[1])).toLocaleString('es-CL')}` : '');
const see = (x, cls = 'ghost small', label = 'Ver detalle') => (hasSheet(x) ? `<button type="button" class="btn ${cls}" data-open-id="ficha-${x.id}"><span>${label}</span></button>` : '');
const add = (site, x, cls = 'small', label = 'Agregar') => (buyable(site, x) ? `<button type="button" class="btn ${cls}" data-add="${x.id}" aria-label="${label} ${esc(plain(x.title))}"><span>${label}</span></button>` : '');
const facts = (f) => (f ? `<dl class="facts">${Object.entries(f).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${rich(v)}</dd></div>`).join('')}</dl>` : '');
const arrows = (what) => `<div class="arrows"><button type="button" aria-label="${what} anterior">${ARROW}</button><button type="button" aria-label="${what} siguiente">${ARROW}</button></div>`;
const slider = (cards, what, cls = '') => `<div class="slider ${cls}"><ul class="track" tabindex="0" aria-label="${esc(what)}">${cards.join('')}</ul><div class="slide-nav"><div class="gauge" aria-hidden="true"><i></i></div>${arrows(esc(what))}</div></div>`;

/** Ficha de un producto o servicio: fotos, datos, formato, cantidad y total. */
function sheet(x, site) {
  const o = optionsOf(x);
  const all = [x.media, ...(x.medias || [])].filter(Boolean);
  const buy = buyable(site, x);
  const src = (m) => esc(m.kind === 'video' ? m.still : m.src);
  return `<dialog class="sheet t-bg" id="ficha-${x.id}" data-id="${x.id}" aria-labelledby="ficha-${x.id}-t"><button type="button" class="x" data-close aria-label="Cerrar"></button>${all.length ? `<div class="sheet-pic t-${x.tone || 'tint'}">${all[0].kind === 'video' ? media(all[0]) : media({ ...all[0], small: '' })}${all.length > 1 ? `<div class="thumbs">${all.map((m, i) => `<button type="button" data-src="${src(m)}" data-cut="${['cut', 'spin'].includes(m.kind) ? 1 : 0}" aria-pressed="${i === 0}" aria-label="Foto ${i + 1}"><img src="${m.small ? esc(m.small) : src(m)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}</div>` : ''}<div class="sheet-body">${x.tag ? `<p class="tag-line">${esc(x.tag)}</p>` : ''}<h2 id="ficha-${x.id}-t">${rich(x.title)}</h2>${x.text ? `<p class="lead">${rich(x.text)}</p>` : ''}${x.detail ? paras(x.detail) : ''}${o.length ? `<fieldset class="opts"><legend>Elige el formato</legend>${o.map(([n, v], i) => `<label><input type="radio" name="f-${x.id}" value="${esc(n)}"${i ? '' : ' checked'}><span>${esc(n)}<b>$${v.toLocaleString('es-CL')}</b></span></label>`).join('')}</fieldset>` : ''}${facts(x.facts)}${buy ? `<div class="sheet-buy"><div class="count qty"><button type="button" aria-label="Menos">−</button><output>1</output><button type="button" aria-label="Más">+</button></div><button type="button" class="btn" data-add="${x.id}"><span>Agregar</span><b data-sheet-price>${esc(o.length ? `$${o[0][1].toLocaleString('es-CL')}` : x.price)}</b></button></div>` : button(site, 'Consultar', '', `Hola, quiero saber más de: ${plain(x.title)}`)}</div></dialog>`;
}

/** Portada con varios productos: el fondo, la palabra y el objeto cambian juntos. */
function heroSlides(s, site) {
  const word = (x) => plain(x.word || x.item.title.split(/\s+/).filter((w) => w.length <= 10).sort((a, b) => b.length - a.length)[0] || x.item.title).slice(0, 10);
  const first = s.slides[0];
  return `<div class="pin" role="group" aria-roledescription="carrusel" aria-label="Productos destacados"><div class="word" aria-hidden="true" style="--n:${word(first).length}">${[...word(first)].map((c, i) => `<i style="--i:${i}">${esc(c)}</i>`).join('')}</div><div class="thing cut">${s.slides.map((x, i) => `<div class="turn${i ? '' : ' now'}" data-word="${esc(word(x))}" data-theme="${x.color}">${media(x.item.media, { first: !i, sizes: '60vw' })}</div>`).join('')}</div><div class="copy"><h1 data-lines>${rich(s.title)}</h1>${s.text ? `<p class="lead">${rich(s.text)}</p>` : ''}<div class="actions">${s.button || s.link ? button(site, s.button || 'Escríbenos', s.link) : ''}${site.schedule ? '<span class="open" data-open hidden></span>' : ''}</div></div><div class="stage-side"><div aria-live="polite">${s.slides.map(({ item: x }, i) => `<div class="pick"${i ? ' hidden' : ''}>${x.tag ? `<p class="tag-line">${esc(x.tag)}</p>` : ''}<h2>${rich(x.title)}</h2>${x.text ? `<p>${rich(x.text)}</p>` : ''}<div class="buy">${price(priceText(x))}${see(x, 'small ghost')}${add(site, x)}</div></div>`).join('')}</div><div class="reel"><button type="button" class="go back" data-go="-1" aria-label="Producto anterior">${ARROW}</button>${s.slides.map(({ item: x }, i) => `<button type="button" data-i="${i}" aria-pressed="${i === 0}" aria-label="Ver ${esc(plain(x.title))}"><img src="${esc(x.media.small || x.media.still || x.media.src)}" alt="" width="64" height="64"></button>`).join('')}<button type="button" class="go" data-go="1" aria-label="Producto siguiente">${ARROW}</button></div></div></div>`;
}

/** Portada: la palabra gigante detrás, el objeto encima y los momentos que aparecen al bajar. */
function hero(s, site) {
  if (s.slides) return heroSlides(s, site);
  const m = s.media;
  const object = m && ['sequence', 'cut', 'spin'].includes(m.kind);
  // La palabra de fondo es decorativa y repite el nombre: no se lee dos veces en voz alta.
  const name = plain(site.brand.name).split(/\s+/).filter((w) => w.length > 2);
  const word = plain(s.word || name.sort((a, b) => b.length - a.length)[0] || site.brand.name).slice(0, 14);
  const chapters = s.chapters || [];
  const copy = `<div class="copy"><h1 data-lines>${rich(s.title)}</h1>${s.text ? `<p class="lead">${rich(s.text)}</p>` : ''}<div class="actions">${button(site, s.button || 'Escríbenos', s.link)}${site.schedule ? '<span class="open" data-open hidden></span>' : ''}</div></div>`;
  return `<div class="pin">${object ? `<div class="word" aria-hidden="true" style="--n:${word.length}">${[...word].map((c, i) => `<i style="--i:${i}">${esc(c)}</i>`).join('')}</div>` : ''}${site.look === 'craft' && object ? '<svg class="paper" viewBox="0 0 600 600" aria-hidden="true"><path class="p1" d="M301 34c71-9 139 25 188 78 45 49 82 112 71 180-11 71-20 151-79 194-56 41-131 78-199 60-70-18-151-37-190-99-40-62-60-146-36-215 23-67 77-122 137-159 33-21 69-34 108-39Z"/><path class="p2" d="M333 96c55 13 96 57 125 105 27 46 41 104 20 152-22 51-60 101-114 118-55 18-122 20-168-14-45-33-86-83-86-139 0-57 30-112 70-152 40-39 98-83 153-70Z"/></svg>' : ''}${m ? `<div class="thing ${m.kind}"><div class="turn">${media(m, { first: true, sizes: '100vw' })}</div></div>` : ''}${copy}${chapters.length ? `<ol class="moments">${chapters.map((c, i) => `<li style="--i:${i}"><h2>${rich(c.title)}</h2>${c.text ? `<p>${rich(c.text)}</p>` : ''}</li>`).join('')}</ol>` : ''}</div>`;
}

/** Color de cada tarjeta apilada: recorre la paleta sin repetir el fondo de su sección. */
const stackTheme = (site, s, i) => { const p = site.palette.filter((t) => t !== s.theme); const use = p.length ? p : site.palette; return use[i % use.length]; };

const RENDER = {
  hero,

  services: (s, site) => {
    const items = s.items;
    if (s.mode === 'stack') return `${head(s)}<ul class="stack">${items.map((x, i) => `<li class="t-${stackTheme(site, s, i)}" style="--i:${i}"><div class="in${x.media ? '' : ' bare'}"><div><h3>${rich(x.title)}</h3>${x.text ? `<p>${rich(x.text)}</p>` : ''}<div class="buy">${price(priceText(x))}${see(x)}</div></div>${x.media ? `<div class="pic ${x.media.kind}">${media(x.media)}</div>` : ''}</div></li>`).join('')}</ul>`;
    if (s.mode === 'rail') return `<div class="railpin">${head(s)}<ul class="rail" tabindex="0" aria-label="${esc(plain(s.title))}">${items.map((x) => `<li>${x.media ? `<div class="pic ${x.media.kind}">${media(x.media, { sizes: '(min-width: 800px) 45vw, 80vw' })}</div>` : ''}<h3>${rich(x.title)}</h3>${x.text ? `<p>${rich(x.text)}</p>` : ''}<div class="buy">${price(priceText(x))}${see(x)}</div></li>`).join('')}</ul></div>`;
    return `${head(s)}<ul class="rows">${items.map((x) => `<li data-r><h3>${hasSheet(x) ? `<button type="button" data-open-id="ficha-${x.id}">${rich(x.title)}</button>` : rich(x.title)}</h3><p>${rich(x.text || '')}</p>${price(priceText(x))}${x.media ? `<div class="peek ${x.media.kind}">${media(x.media)}</div>` : ''}</li>`).join('')}</ul>`;
  },

  catalog: (s, site) => {
    const cats = [...new Set(s.items.map((x) => x.category).filter(Boolean))];
    return `${head(s)}${cats.length > 1 ? `<div class="filters" role="group" aria-label="Filtrar">${['', ...cats].map((c, i) => `<button type="button" data-cat="${esc(c)}" aria-pressed="${i === 0}">${esc(c || 'Todo')}</button>`).join('')}</div>` : ''}<ul class="shop">${s.items.map((x, i) => `<li data-cat="${esc(x.category || '')}" style="view-transition-name:${s.id}-${i}">${x.media ? `<div class="pic ${x.media.kind}">${media(x.media, { sizes: '(min-width: 800px) 30vw, 50vw' })}</div>` : ''}<h3>${rich(x.title)}</h3>${x.text ? `<p>${rich(x.text)}</p>` : ''}<div class="buy">${price(priceText(x))}${see(x)}${add(site, x) || (hasSheet(x) ? '' : button(site, s.button || 'Pedir', '', `Hola, me interesa: ${plain(x.title)}${x.price ? ` (${x.price})` : ''}`, 'small'))}</div></li>`).join('')}</ul>`;
  },

  order: (s, site) => `<div class="order"><div>${head(s)}<ul>${s.items.map((x) => `<li${buyable(site, x) && !x.options ? ` data-id="${x.id}"` : ''}><div><h3>${rich(x.title)}</h3>${x.text ? `<p>${rich(x.text)}</p>` : ''}</div>${price(priceText(x))}${buyable(site, x) && !x.options ? `<div class="qty"><button type="button" aria-label="Quitar ${esc(plain(x.title))}" disabled>−</button><output aria-label="Cantidad">0</output><button type="button" aria-label="Agregar ${esc(plain(x.title))}">+</button></div>` : see(x)}</li>`).join('')}</ul></div><aside><p class="sum">Tu pedido</p><ul data-lines-cart></ul><p class="total" data-total aria-live="polite">$0</p><a class="btn" data-send href="#" target="_blank" rel="noopener"><span>${esc(s.button || 'Enviar por WhatsApp')}</span></a></aside></div>`,

  prices: (s, site) => `${head(s)}<ul class="plans">${s.items.map((x) => `<li data-r${x.featured ? ' class="featured"' : ''}><h3>${rich(x.title)}</h3>${price(x.price)}<div>${x.text ? `<p>${rich(x.text)}</p>` : ''}${x.features?.length ? `<ul class="ticks">${x.features.map((f) => `<li>${rich(f)}</li>`).join('')}</ul>` : ''}</div>${button(site, s.button || 'Lo quiero', '', `Hola, me interesa: ${plain(x.title)}${x.price ? ` (${x.price})` : ''}`, x.featured ? '' : 'ghost')}</li>`).join('')}</ul>`,

  steps: (s) => `<div class="steps">${head(s)}<ol>${s.items.map((x) => `<li><h3>${rich(x.title)}</h3>${x.text ? `<p>${rich(x.text)}</p>` : ''}</li>`).join('')}</ol></div>`,

  slider: (s, site) => `${head(s)}${slider(s.items.map((x) => `<li class="card">${x.media ? `<div class="pic ${x.media.kind} t-${x.tone || 'tint'}">${media(x.media, { sizes: '(min-width: 800px) 32vw, 78vw' })}</div>` : ''}${x.tag ? `<p class="tag-line">${esc(x.tag)}</p>` : ''}<h3>${rich(x.title)}</h3>${x.text ? `<p>${rich(x.text)}</p>` : ''}<div class="buy">${price(priceText(x))}${see(x)}${add(site, x) || (hasSheet(x) ? '' : button(site, s.button || 'Consultar', '', `Hola, me interesa: ${plain(x.title)}`, 'small'))}</div></li>`), plain(s.title) || 'Destacados')}`,

  finder: (s) => `<div class="finder"><div>${head(s)}<div class="gauge" aria-hidden="true"><i></i></div><button type="button" class="back" hidden>Volver</button></div><div class="ask">${s.items.map((q, i) => `<fieldset${i ? ' hidden' : ''}><legend>${rich(q.q)}</legend>${q.options.map((o) => `<button type="button" data-text="${esc(o.text)}" data-to="${o.ids.join(' ')}">${rich(o.text)}</button>`).join('')}</fieldset>`).join('')}<div class="found" hidden><div class="found-pic"></div><div><p class="why"></p><h3></h3><p class="about"></p><div class="actions"><button type="button" class="btn ghost"><span>Ver detalle</span></button><button type="button" class="btn"><span>Agregar</span></button></div></div></div></div></div>`,

  booking: (s, site) => `<div class="booking" data-hours="${esc(JSON.stringify(schedule(s.hours || site.brand.hours)))}"><div>${head(s)}<fieldset class="what"><legend>¿Qué quieres reservar?</legend>${s.items.map((x, i) => `<label><input type="radio" name="${s.id}" value="${esc(plain(x.title))}" data-minutes="${Number(x.minutes) || 60}"${i ? '' : ' checked'}><span><b>${rich(x.title)}</b>${x.text ? `<small>${rich(x.text)}</small>` : ''}${price(x.price)}</span></label>`).join('')}</fieldset></div><div class="agenda"><p>Día</p><div class="days"></div><p>Hora</p><div class="times"></div><p class="when" aria-live="polite"></p><a class="btn off" href="#" target="_blank" rel="noopener"><span>${esc(s.button || 'Pedir esta hora')}</span></a><small>Te confirmamos por WhatsApp si la hora sigue libre.</small></div></div>`,

  zones: (s) => `<div class="zones"><div>${head(s)}<div class="chips">${s.items.map((x) => `<button type="button" data-zone="${esc(plain(x.title))}" aria-pressed="false">${rich(x.title)}</button>`).join('')}</div></div><div class="answer" aria-live="polite"><strong>¿Dónde estás?</strong><p>Elige tu sector y te decimos cuánto cuesta y cuándo llega.</p></div></div>`,

  tabs: (s) => `${head(s)}<div class="tabs"><div role="tablist" aria-label="${esc(plain(s.title))}">${s.items.map((x, i) => `<button type="button" role="tab" id="${s.id}-t${i}" aria-controls="${s.id}-p${i}" aria-selected="${i === 0}">${rich(x.title)}</button>`).join('')}</div>${s.items.map((x, i) => `<div role="tabpanel" id="${s.id}-p${i}" aria-labelledby="${s.id}-t${i}"${i ? ' hidden' : ''}><div>${x.text ? `<p class="lead">${rich(x.text)}</p>` : ''}${facts(x.facts)}${x.list ? `<ol>${x.list.map((l) => `<li>${rich(l)}</li>`).join('')}</ol>` : ''}</div>${x.media ? `<div class="pic ${x.media.kind}">${media(x.media)}</div>` : ''}</div>`).join('')}</div>`,

  spots: (s) => `${head(s)}<div class="spots"><div class="map-pic">${media(s.media, { sizes: '100vw' })}<div role="tablist" aria-label="${esc(plain(s.title))}">${s.items.map((x, i) => `<button type="button" role="tab" id="${s.id}-t${i}" aria-controls="${s.id}-p${i}" aria-selected="${i === 0}" aria-label="${esc(plain(x.title))}" style="left:${Number(x.x)}%;top:${Number(x.y)}%"></button>`).join('')}</div></div><div class="said">${s.items.map((x, i) => `<div role="tabpanel" id="${s.id}-p${i}" aria-labelledby="${s.id}-t${i}"${i ? ' hidden' : ''}><h3>${rich(x.title)}</h3>${x.text ? `<p>${rich(x.text)}</p>` : ''}</div>`).join('')}</div></div>`,

  // El texto se va encendiendo palabra por palabra; la foto se abre.
  about: (s, site) => { const [first, ...rest] = String(s.text).split(/\n\s*\n/); return `<div class="tell${s.media ? '' : ' solo'}"><div>${s.title ? `<h2 class="kicker">${rich(s.title)}</h2>` : ''}<p class="big" data-ink>${rich(first.trim())}</p>${rest.length ? `<div class="more" data-r>${paras(rest.join('\n\n'))}</div>` : ''}${s.button ? button(site, s.button, s.link) : ''}</div>${s.media ? `<div class="pic grow ${s.media.kind}">${media(s.media)}</div>` : ''}</div>`; },

  gallery: (s) => { const rows = s.medias.length > 3 ? [s.medias.filter((_, i) => i % 2 === 0), s.medias.filter((_, i) => i % 2)] : [s.medias]; return `${head(s)}<div class="drift">${rows.map((r, k) => `<div class="lane" data-dir="${k ? -1 : 1}">${r.map((m) => `<figure>${m.kind === 'image' ? `<button type="button" data-zoom="${esc(m.src)}" aria-label="Ampliar foto">` : ''}${media(m, { sizes: '(min-width: 800px) 45vw, 80vw' })}${m.kind === 'image' ? '</button>' : ''}</figure>`).join('')}</div>`).join('')}</div>`; },

  compare: (s) => `${head(s)}<div class="compare" style="--x:50%">${media(s.after)}<div class="over">${media(s.before)}</div><span class="tag a">Antes</span><span class="tag b">Después</span><input type="range" min="0" max="100" value="50" aria-label="Comparar antes y después"></div>`,

  strip: (s) => { const line = s.words.map((w) => `<span>${rich(w)}</span>`).join(''); return `<div class="strip"><div class="run">${line}<span class="dup" aria-hidden="true">${line}</span></div></div>`; },

  video: (s) => `${head(s)}<video class="player${s.media.h > s.media.w ? ' tall' : ''}" src="${esc(s.media.src)}" poster="${esc(s.media.still)}" width="${s.media.w}" height="${s.media.h}" controls playsinline preload="none"></video>`,

  faq: (s) => `<div class="faq">${head(s)}<div>${s.items.map((x) => `<details><summary>${rich(x.q)}</summary><div>${paras(x.a)}</div></details>`).join('')}</div></div>`,

  reviews: (s, site) => `${head(s)}<div class="reviews">${s.items.map((x) => `<blockquote data-r><p>${rich(x.text)}</p><footer>${esc(x.name)}${x.source ? `, ${esc(x.source)}` : ''}${site.demo ? ' (opinión de ejemplo)' : ''}</footer></blockquote>`).join('')}</div>`,

  cta: (s, site) => `<div class="cta"><h2 data-lines>${rich(s.title)}</h2>${s.text ? `<p data-r>${rich(s.text)}</p>` : ''}${button(site, s.button || 'Escríbenos', s.link, '', 'huge')}</div>`,

  contact: (s, site) => {
    const b = site.brand;
    const place = [b.address, b.city].filter(Boolean).join(', ');
    const map = s.map !== false && b.address ? `https://www.google.com/maps?q=${encodeURIComponent(`${b.name}, ${place}`)}` : '';
    const rows = [
      b.whatsapp && ['WhatsApp', `<a href="${esc(waLink(b, site.message))}" target="_blank" rel="noopener">${esc(b.whatsapp)}</a>`],
      b.phone && digits(b.phone) !== digits(b.whatsapp) && ['Teléfono', `<a href="${telLink(b.phone)}">${esc(b.phone)}</a>`],
      b.email && ['Correo', `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>`],
      place && [b.address ? 'Dirección' : 'Ciudad', map ? `<a href="${esc(map)}" target="_blank" rel="noopener">${esc(place)}</a>` : esc(place)],
      b.hours && ['Horario', `${b.hours.split(';').map((h) => esc(h.trim())).join('<br>')}${site.schedule ? '<br><span class="open" data-open hidden></span>' : ''}`]
    ].filter(Boolean);
    return `<div class="contact${map ? '' : ' solo'}"><div>${head(s)}<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${button(site, s.button || 'Escríbenos')}</div>${map ? `<iframe title="Mapa de ${esc(b.name)}" src="${esc(map)}&amp;output=embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>` : ''}</div>`;
  }
};

const social = (b) => [
  b.instagram && ['Instagram', `https://www.instagram.com/${b.instagram}/`], b.facebook && ['Facebook', /^https?:/.test(b.facebook) ? b.facebook : `https://www.facebook.com/${b.facebook}`], b.tiktok && ['TikTok', `https://www.tiktok.com/@${b.tiktok}`]
].filter(Boolean);

/** "Lunes a viernes 9:00 a 19:00; Sábado 10:00 a 14:00" → [[día, desde, hasta]] en minutos (0 = domingo). Vacío si no se entiende. */
function schedule(hours) {
  const days = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  const out = [];
  for (const part of String(hours || '').split(';').map((x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()).filter(Boolean)) {
    const named = [...part.matchAll(new RegExp(days.join('|'), 'g'))].map((m) => days.indexOf(m[0]));
    const times = [...part.matchAll(/(\d{1,2})[:.](\d{2})/g)].map((m) => m[1] * 60 + Number(m[2]));
    if (times.length < 2 || times.length % 2) { if (/cerrado/.test(part)) continue; return []; }
    let list = named;
    if (/todos los dias/.test(part)) list = [0, 1, 2, 3, 4, 5, 6];
    else if (named.length === 2 && /(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo) a /.test(part)) { list = []; for (let d = named[0]; ; d = (d + 1) % 7) { list.push(d); if (d === named[1]) break; } }
    if (!list.length) return [];
    for (const d of list) for (let i = 0; i < times.length; i += 2) out.push([d, times[i], times[i + 1] || 1440]);
  }
  return out;
}

/** Datos que Google usa para mostrar el negocio. */
function jsonLd(site, image) {
  const b = site.brand;
  const data = { '@context': 'https://schema.org', '@type': 'LocalBusiness', name: b.name, description: site.description || undefined, telephone: b.phone || b.whatsapp, email: b.email, url: b.web, image: b.web && image ? new URL(image, b.web.replace(/\/?$/, '/')).href : undefined, address: b.address ? { '@type': 'PostalAddress', streetAddress: b.address, addressLocality: b.city } : undefined, sameAs: social(b).length ? social(b).map((x) => x[1]) : undefined };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** site: guion revisado con sus imágenes listas. css, js, icon, logo y cover son rutas dentro de la web. */
function page(site, { css, js, icon, logo, cover, credits, preload = [], year }) {
  const b = site.brand;
  const times = schedule(b.hours);
  const zones = site.sections.find((x) => x.type === 'zones')?.items;
  const list = [...(site.products?.values() || [])];
  const shop = list.some((x) => buyable(site, x));
  const store = { key: `${b.name}`.toLowerCase().replace(/\W+/g, '-'), wa: waNumber(b.whatsapp), products: Object.fromEntries(list.map((x) => [x.id, { title: plain(x.title), text: plain(x.text), price: amount(x.price), options: x.options ? optionsOf(x) : undefined, img: x.media ? x.media.small || x.media.still || x.media.src : undefined, sheet: hasSheet(x) }])), zones: zones?.map((z) => [plain(z.title), amount(z.price), plain(z.text), z.price || '']) };
  site.schedule = times.length && site.lang === 'es-CL' ? times : null;
  const web = b.web && /^https?:/.test(b.web) ? b.web.replace(/\/?$/, '/') : '';
  const menu = site.sections.filter((s) => !['hero', 'cta', 'strip'].includes(s.type) && s.menu !== false && s.title).slice(0, 5);
  const wa = waLink(b, site.message);
  const names = menu.map((s) => [s.id, typeof s.menu === 'string' ? plain(s.menu) : plain(s.title).length > 18 ? SHORT[s.type] || plain(s.title) : plain(s.title)]);
  return `<!DOCTYPE html>
<!-- Página generada: NO editar este archivo, el próximo cambio lo reemplaza. Se corrige el guion.json de la carpeta de arriba con la skill quick-site: site.js fix "<guion.json>" "hero.title=…" -->
<html lang="${esc(site.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(site.title)}</title>
${site.description ? `<meta name="description" content="${esc(site.description.slice(0, 300))}">\n` : ''}${web ? `<link rel="canonical" href="${esc(web)}">\n<meta property="og:url" content="${esc(web)}">\n` : ''}${site.demo ? '<meta name="robots" content="noindex">\n' : ''}<meta property="og:type" content="website">
<meta property="og:title" content="${esc(site.title)}">
${site.description ? `<meta property="og:description" content="${esc(site.description.slice(0, 300))}">\n` : ''}${cover ? `<meta property="og:image" content="${esc(web + cover)}">\n<meta name="twitter:card" content="summary_large_image">\n` : ''}<meta name="theme-color" content="${site.tokens.themes[site.sections[0].theme].bg}">
<link rel="icon" href="${esc(icon)}">
${preload.map((f) => `<link rel="preload" href="${esc(f)}" as="font" type="font/woff2" crossorigin>\n`).join('')}<link rel="stylesheet" href="${esc(css)}">
<script>if(!matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.classList.add('move')</script>
<script type="application/ld+json">${jsonLd(site, cover)}</script>
</head>
<body class="look-${site.look}"${site.schedule ? ` data-hours="${esc(JSON.stringify(site.schedule))}"` : ''}>
<a class="skip" href="#contenido">Ir al contenido</a>
<nav class="bar t-${site.sections[0].theme}" aria-label="Principal"><a class="brand" href="#">${logo ? `<img src="${esc(logo)}" alt="${esc(b.name)}" height="44">` : esc(b.name)}</a><div class="links">${names.map(([id, n]) => `<a href="#${id}">${esc(n)}</a>`).join('')}</div>${shop ? '<button type="button" class="btn small bag" data-cart data-open-id="carrito"><span>Pedido</span><b data-count hidden>0</b></button>' : button(site, 'Contacto', '', '', 'small')}${names.length ? '<button type="button" class="burger" data-open-id="menu" aria-label="Abrir menú"><i></i><i></i></button>' : ''}</nav>
<main id="contenido">
${site.sections.map((s) => `<section id="${s.id}" class="s-${s.type} t-${s.theme}${s.type === 'hero' ? ` h-${s.slides ? 'slides' : s.media?.kind || 'none'}` : ''}${s.mode ? ` m-${s.mode}` : ''}"${s.type === 'hero' ? ` style="--scenes:${(s.chapters || []).length}${s.focus ? `;--focus:${s.focus}` : ''}"` : ''}>${['hero', 'strip'].includes(s.type) ? RENDER[s.type](s, site) : `<div class="wrap">${RENDER[s.type](s, site)}</div>`}</section>`).join('\n')}
</main>
<footer class="foot t-deep"><div class="wrap"><p class="sign" aria-hidden="true" style="--n:${Math.max(5, b.name.length)}">${esc(b.name)}</p><div class="links">${social(b).map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${n}</a>`).join('')}</div><small>© ${year} ${esc(b.name)}${b.tagline ? `. ${esc(b.tagline)}` : ''}</small>${credits.length ? `<details class="credits"><summary>Créditos de las fotos</summary><p>${credits.map((c) => `<a href="${esc(c.page)}" target="_blank" rel="noopener">${esc(c.author)}</a> (${esc(c.license)})`).join(', ')}</p></details>` : ''}</div></footer>
${wa ? `<a class="wa" href="${esc(wa)}" target="_blank" rel="noopener" aria-label="Escribir por WhatsApp"><svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15L2 22l5.1-1.3A10 10 0 1 0 12 2Zm0 18.2a8.200 8.200 0 0 1-4.200-1.150l-.3-.180-3 .800.800-2.900-.200-.300A8.200 8.200 0 1 1 12 20.200Zm4.500-6.100c-.250-.130-1.460-.720-1.690-.800-.230-.080-.390-.120-.560.130-.160.240-.640.800-.780.960-.140.160-.290.180-.530.060a6.700 6.700 0 0 1-3.340-2.920c-.250-.430.250-.400.720-1.340.080-.160.040-.300-.020-.430l-.760-1.830c-.200-.480-.400-.410-.560-.420h-.480a.920.920 0 0 0-.660.310c-.230.250-.870.850-.870 2.080s.890 2.410 1.010 2.580c.130.160 1.760 2.690 4.270 3.770 1.590.690 2.210.740 3 .630.480-.070 1.460-.600 1.670-1.180.200-.580.200-1.070.140-1.180-.060-.100-.230-.160-.470-.290Z"/></svg></a>` : ''}
${names.length ? `<dialog class="menu t-brand" id="menu" aria-label="Menú"><button type="button" class="x" data-close aria-label="Cerrar"></button><nav>${names.map(([id, n], i) => `<a href="#${id}" style="--i:${i}">${esc(n)}</a>`).join('')}</nav></dialog>` : ''}
${shop ? `<dialog class="cart t-bg" id="carrito" aria-label="Tu pedido"><button type="button" class="x" data-close aria-label="Cerrar"></button><h2>Tu pedido</h2><ul data-lines-cart></ul>${zones ? `<label class="ship">Despacho<select data-zone-select><option value="">Retiro en el local</option>${zones.map((z) => `<option value="${esc(plain(z.title))}">${esc(plain(z.title))}${z.price ? ` · ${esc(z.price)}` : ''}</option>`).join('')}</select></label>` : ''}<div class="cart-end"><p>Total <strong data-total aria-live="polite">$0</strong></p><a class="btn" data-send href="#" target="_blank" rel="noopener"><span>Enviar por WhatsApp</span></a><small>Confirmas el pago y la entrega en la conversación.</small></div></dialog><p class="sr" data-say aria-live="polite"></p>` : ''}
${list.filter(hasSheet).map((x) => sheet(x, site)).join('\n')}
${site.sections.some((x) => x.type === 'gallery') ? `<dialog class="zoom" aria-label="Foto ampliada"><button type="button" class="x" data-close aria-label="Cerrar"></button><img alt=""><div class="arrows"><button type="button" data-turn="-1" aria-label="Foto anterior">${ARROW}</button><span class="where"></span><button type="button" data-turn="1" aria-label="Foto siguiente">${ARROW}</button></div></dialog>` : ''}
${site.demo ? '<p class="demo">Demostración: negocio y datos de ejemplo</p>' : ''}
<script type="application/json" id="tienda">${JSON.stringify(store).replace(/</g, '\\u003c')}</script>
<script src="${esc(js)}" defer></script>
</body>
</html>
`;
}

module.exports = { page, stackTheme, waNumber, schedule, amount, esc };

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual([waNumber('+56 9 1234 5678'), waNumber('912345678'), waNumber('+34 600 111 222')], ['56912345678', '56912345678', '34600111222']);
  assert.deepStrictEqual(schedule('Viernes a domingo 9:00 a 13:00 y 15:00 a 19:00').length, 6);
  assert.deepStrictEqual(schedule('Sábado y domingo 10:00 a 14:00; Lunes cerrado'), [[6, 600, 840], [0, 600, 840]]);
  assert.deepStrictEqual(schedule('Según agenda'), []);
  assert.deepStrictEqual([amount('$9.990'), amount('Desde $5.000'), amount('Cotizar')], [9990, 0, 0]);
  const site = { brand: { name: 'A & <b>B</b>', whatsapp: '912345678' }, look: 'craft', lang: 'es-CL', title: 'T', description: '', message: 'Hola ñ', tokens: { themes: { bg: { bg: '#fff' } } }, palette: ['bg'], sections: [{ type: 'hero', id: 'a', theme: 'bg', title: 'Pan *rico* <script>', media: { kind: 'cut', src: 'x', w: 1, h: 1, alt: '' } }, { type: 'catalog', id: 'c', theme: 'bg', title: 'C', items: [{ id: 'pan', title: 'Pan', price: '$1.500', category: 'x' }, { title: 'Té', category: 'y' }] }, { type: 'order', id: 'o', theme: 'bg', title: 'O', items: [{ id: 'pan', title: 'Pan', price: '$1.500' }] }, { type: 'contact', id: 'z', theme: 'bg', title: 'Contacto' }] };
  const html = page(site, { css: 's.css', js: 'm.js', icon: 'i', credits: [], year: 2027 });
  assert.ok(html.includes('Pan <em>rico</em> &lt;script&gt;') && !html.includes('<b>B'));
  assert.ok(html.includes('text=Hola%2C%20me%20interesa%3A%20T%C3%A9') && html.includes('data-add="pan"') && html.includes('data-id="pan"'));
  assert.ok(!/undefined|\[object/.test(html));
  console.log('OK sections.js');
}
