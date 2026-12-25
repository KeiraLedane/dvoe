import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, VAPID_PUBLIC } from './config.js';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app'), dlg = $('#dlg');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const human = s => new Date(s + 'T12:00').toLocaleDateString('ru-RU', { day:'numeric', month:'long', weekday:'short' });
// сообщение показываем и поверх открытого окна
const toast = m => { const t = $('#toast'); (dlg.open ? dlg : document.body).append(t); t.textContent = m; t.style.display = 'block'; clearTimeout(t.h); t.h = setTimeout(() => t.style.display = 'none', 4000); };
const run = async q => { const { data, error } = await q; if (error) { toast('Не получилось: ' + error.message); throw error; } return data; };

// пришли по ссылке из письма для сброса пароля
let recovery = location.hash.includes('type=recovery');
const linkFailed = location.hash.includes('error_code=');
let db, me, tab = 'calendar', month = new Date(), day = iso(new Date()), partner = null, signup = false, section = null;
let viewing = null; // чей профиль открыт
const SECTIONS = { food:'Вкусно покушать', walk:'Маршруты' };
const points = x => String(x.route || '').split('\n').map(s => s.trim()).filter(Boolean);
let S = { profile:{}, people:{}, friends:[], plans:[], wishes:[], places:[], photos:{} };

if (SUPABASE_URL.includes('ВСТАВЬ')) {
  app.innerHTML = '<div class="auth center"><div class="logo">Двое</div><div class="card">Почти готово! Впиши ключи Supabase в файл <b>config.js</b> (смотри инструкцию).</div></div>';
} else {
  db = createClient(SUPABASE_URL, SUPABASE_KEY);
  navigator.serviceWorker?.register('sw.js');
  db.auth.onAuthStateChange((event, session) => setTimeout(async () => {
    const id = session?.user.id;
    if (event === 'PASSWORD_RECOVERY') recovery = true;
    if (recovery && id) { me = id; if (!$('#np')) newPasswordScreen(); return; }
    if (!id) recovery = false;
    if (id === me && app.innerHTML) return;
    me = id; viewing = null; partner = null; tab = 'calendar'; section = null; dlg.close();
    S = { profile:{}, people:{}, friends:[], plans:[], wishes:[], places:[], photos:{} };
    if (me) { await load(); render(); } else authScreen();
  }));
  if (linkFailed) setTimeout(() => toast('Ссылка из письма устарела. Запроси новую'), 500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 30000);
}

async function refresh() {
  // не перерисовываем, пока человек что-то вводит или выбрал фото
  const busy = () => dlg.open || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || tab === 'profile';
  if (!me || recovery || busy()) return;
  await load(); if (!recovery && !busy()) render();
}

async function load() {
  const [profiles, friends, plans, wishes] = await Promise.all([
    run(db.from('profiles').select()), run(db.from('friendships').select()),
    run(db.from('plans').select().order('date').order('time')),
    run(db.from('wishes').select().order('created_at', { ascending:false }))]);
  const people = Object.fromEntries(profiles.map(p => [p.id, p]));
  S = { ...S, people, profile: people[me] || {}, friends, plans, wishes };
  // отдельно, чтобы приложение работало и до создания новой таблицы
  const { data: places } = await db.from('places').select().order('created_at', { ascending:false });
  S.places = places || [];
  const need = wishes.map(w => w.photo_path).filter(p => p && !(S.photos[p]?.until > Date.now()));
  if (need.length) {
    const { data } = await db.storage.from('wishes').createSignedUrls(need, 3600);
    data?.forEach(x => { if (x.signedUrl) S.photos[x.path] = { url:x.signedUrl, until: Date.now() + 3e6 }; });
  }
}

function authScreen() {
  app.innerHTML = `<div class="auth"><div class="logo">Двое</div><p class="center mute">планы и хотелки, свои и общие</p>
  <form class="card" id="af"><h2 style="margin-top:0">${signup ? 'Регистрация' : 'Вход'}</h2>
  ${signup ? '<label>Username (латиница, цифры, _)<input name="username" required pattern="[A-Za-z0-9_]{3,20}" autocapitalize="off"></label>' : ''}
  <label>Почта<input name="email" type="email" required autocomplete="email"></label>
  <label>Пароль<input name="password" type="password" minlength="6" required autocomplete="${signup ? 'new' : 'current'}-password"></label>
  <button class="main" style="width:100%">${signup ? 'Создать аккаунт' : 'Войти'}</button></form>
  <div class="center">${signup ? '' : '<button class="plain" data-act="forgot">Забыли пароль?</button><br>'}<button class="plain" data-act="switch">${signup ? 'Уже есть аккаунт? Войти' : 'Нет аккаунта? Зарегистрироваться'}</button></div></div>`;
  $('#af').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (signup) {
      if (!await run(db.rpc('username_free', { u:f.username }))) return toast('Этот username уже занят');
      const d = await run(db.auth.signUp({ email:f.email, password:f.password, options:{ data:{ username:f.username.toLowerCase() } } }));
      if (!d.session) toast('Проверь почту и подтверди адрес');
    } else await run(db.auth.signInWithPassword({ email:f.email, password:f.password }));
  };
}

function forgotScreen() {
  app.innerHTML = `<div class="auth"><div class="logo">Двое</div>
  <form class="card" id="fp"><h2 style="margin-top:0">Восстановление пароля</h2><p class="mute">Напиши почту аккаунта, и мы пришлём ссылку.</p>
  <label>Почта<input name="email" type="email" required autocomplete="email"></label>
  <button class="main" style="width:100%">Прислать ссылку</button></form>
  <div class="center"><button class="plain" data-act="back">‹ Назад ко входу</button></div></div>`;
  $('#fp').onsubmit = async e => {
    e.preventDefault();
    const btn = $('button', e.target); btn.disabled = true;
    try {
      await run(db.auth.resetPasswordForEmail(new FormData(e.target).get('email'), { redirectTo: location.origin + location.pathname }));
      toast('Если такой аккаунт есть, письмо уже в пути. Проверь и «Спам»');
    } finally { btn.disabled = false; }
  };
}

function newPasswordScreen() {
  dlg.close();
  app.innerHTML = `<div class="auth"><div class="logo">Двое</div>
  <form class="card" id="np"><h2 style="margin-top:0">Новый пароль</h2>
  <label>Придумай пароль<input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
  <label>Повтори его<input name="again" type="password" minlength="6" required autocomplete="new-password"></label>
  <button class="main" style="width:100%">Сохранить</button></form></div>`;
  $('#np').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (f.get('password') !== f.get('again')) return toast('Пароли не совпадают');
    await run(db.auth.updateUser({ password: f.get('password') }));
    recovery = false; history.replaceState(null, '', location.pathname);
    tab = 'calendar'; await load(); render(); toast('Пароль изменён');
  };
}

const other = f => f.from_id === me ? f.to_id : f.from_id;
const mates = () => S.friends.filter(f => f.status === 'accepted').map(other);
const name = id => S.people[id]?.nick || S.people[id]?.username || 'друг';
const ava = (p, big = '') => p?.avatar_url ? `<img class="ava ${big}" src="${esc(p.avatar_url)}" alt="">` : `<div class="ava ${big}">${esc((p?.nick || p?.username || '?')[0].toUpperCase())}</div>`;
const shared = x => x.shared_with && mates().includes(x.owner_id === me ? x.shared_with : x.owner_id);
const shareTag = x => shared(x) ? `<span class="tag">♡ вместе с ${esc(name(x.owner_id === me ? x.shared_with : x.owner_id))}</span>` : '';

const planCard = p => `<div class="card item row ${p.done ? 'done' : ''}">
  <input type="checkbox" data-done="plans" data-id="${p.id}" ${p.done ? 'checked' : ''} aria-label="Выполнено">
  <div class="grow"><button class="title" data-act="plan" data-id="${p.id}">${esc(p.title)}</button>
  <div class="mute">${human(p.date)}${p.time ? ' · ' + p.time.slice(0,5) : ''}${p.remind_at ? ' · с напоминанием' : ''}</div>
  ${p.note ? `<div style="white-space:pre-line">${esc(p.note)}</div>` : ''}${shareTag(p)}</div></div>`;

const wishCard = w => { const mine = w.owner_id === me || shared(w); return `<div class="card item ${w.done ? 'done' : ''}">
  ${S.photos[w.photo_path] ? `<img class="photo" src="${esc(S.photos[w.photo_path].url)}" alt="">` : ''}
  ${mine ? `<button class="title" data-act="wish" data-id="${w.id}">${esc(w.title)}</button>` : `<div class="title" style="cursor:default">${esc(w.title)}</div>`}
  ${w.note ? `<div class="mute">${esc(w.note)}</div>` : ''}
  ${/^https?:\/\//i.test(w.link || '') ? `<div><a href="${esc(w.link)}" target="_blank" rel="noopener noreferrer">Открыть ссылку ↗</a></div>` : ''}
  ${shareTag(w)}${mine ? `<label class="row"><input type="checkbox" data-done="wishes" data-id="${w.id}" ${w.done ? 'checked' : ''}>исполнено</label>` : w.done ? '<div class="mute">уже исполнено</div>' : ''}</div>`; };

const placeCard = x => `<div class="card item ${x.done ? 'done' : ''}">
  <button class="title" data-act="place" data-id="${x.id}">${esc(x.title)}</button>
  ${x.date ? `<div class="mute">${human(x.date)}${x.time ? ' · ' + x.time.slice(0,5) : ''}</div>` : ''}
  ${x.address ? `<div><a href="https://yandex.ru/maps/?text=${encodeURIComponent(x.address)}" target="_blank" rel="noopener noreferrer">${esc(x.address)}</a></div>` : ''}
  ${x.price ? `<div>Стоимость: ${esc(x.price)}</div>` : ''}
  ${points(x).length ? `<ol class="way">${points(x).map(s => `<li><a href="https://yandex.ru/maps/?text=${encodeURIComponent(s)}" target="_blank" rel="noopener noreferrer">${esc(s)}</a></li>`).join('')}</ol>` : ''}
  ${points(x).length > 1 ? `<div><a href="https://www.google.com/maps/dir/${points(x).map(encodeURIComponent).join('/')}" target="_blank" rel="noopener noreferrer">Весь маршрут на карте ↗</a></div>` : ''}
  ${x.note ? `<div class="mute">${esc(x.note)}</div>` : ''}
  ${/^https?:\/\//i.test(x.link || '') ? `<div><a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">Открыть ссылку ↗</a></div>` : ''}
  ${shareTag(x)}<div style="margin-top:8px"><button class="soft" data-act="toplan" data-id="${x.id}">Добавить в планы</button></div>
  <label class="row"><input type="checkbox" data-done="places" data-id="${x.id}" ${x.done ? 'checked' : ''}>уже были</label></div>`;

const list = (items, fn, empty) => items.length ? items.map(fn).join('') : `<p class="mute">${empty}</p>`;

function calendar() {
  const y = month.getFullYear(), m = month.getMonth();
  const offset = (new Date(y, m, 1).getDay() + 6) % 7;
  const cells = Math.ceil((offset + new Date(y, m+1, 0).getDate()) / 7) * 7;
  let grid = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(d => `<div class="wd">${d}</div>`).join('');
  for (let i = 0; i < cells; i++) {
    const d = new Date(y, m, 1 - offset + i), k = iso(d);
    const ps = S.plans.filter(p => p.date === k);
    grid += `<button class="day ${d.getMonth() !== m ? 'other' : ''} ${k === iso(new Date()) ? 'today' : ''} ${k === day ? 'sel' : ''}" data-act="day" data-day="${k}" aria-label="${human(k)}, планов: ${ps.length}">${d.getDate()}<span class="dots">${ps.slice(0,3).map(p => `<i class="${shared(p) ? 'sh' : ''}"></i>`).join('')}</span></button>`;
  }
  const title = month.toLocaleDateString('ru-RU', { month:'long', year:'numeric' }).replace(' г.', '');
  return `<div class="head"><button data-act="month" data-step="-1" aria-label="Назад">‹</button><h1>${title[0].toUpperCase() + title.slice(1)}</h1><button data-act="month" data-step="1" aria-label="Вперёд">›</button></div>
  <div class="cal">${grid}</div><div class="head" style="margin-top:20px"><h2>${human(day)}</h2><button class="main" data-act="plan">+ План</button></div>
  ${list(S.plans.filter(p => p.date === day), planCard, 'На этот день пока ничего нет')}`;
}

function plans() {
  const today = iso(new Date());
  const next = S.plans.filter(p => p.date >= today), past = S.plans.filter(p => p.date < today).reverse();
  return `<div class="head"><h1>Планы</h1><button class="main" data-act="plan">+ План</button></div>
  ${list(next, planCard, 'Впереди пока пусто. Добавь первый план!')}
  ${past.length ? '<h2>Прошедшие</h2>' + past.map(planCard).join('') : ''}`;
}

function wishlist() {
  return `<div class="head"><h1>Wishlist</h1><button class="main" data-act="wish">+ Хотелка</button></div>
  <div class="grid">${list(S.wishes.filter(w => w.owner_id === me), wishCard, 'Здесь будут твои хотелки')}</div>`;
}

function events() {
  return `<div class="head"><h1>Мероприятия</h1><button class="main" data-act="place">+ Добавить</button></div>
  <div class="grid">${list(S.places.filter(x => x.kind === 'event'), placeCard, 'Сюда можно записать, куда хочется попасть')}</div>`;
}

function places() {
  if (!section) return `<h1>Куда сходить</h1><div class="submenu">${Object.entries(SECTIONS).map(([k,n]) => `<button data-act="section" data-section="${k}">${n}<span>›</span></button>`).join('')}</div>`;
  // старые записи из «Эстетичных локаций» показываем в маршрутах
  const items = S.places.filter(x => x.kind === section || (section === 'walk' && x.kind === 'look'));
  return `<button class="back" data-act="section" data-section="">‹ Куда сходить</button><h2>${SECTIONS[section]}</h2>
  <button class="main" data-act="place">+ ${section === 'walk' ? 'Маршрут' : 'Место'}</button>
  <div class="grid ${section === 'walk' ? 'routes' : ''}" style="margin-top:14px">${list(items, placeCard, section === 'walk' ? 'Маршрутов пока нет. Собери первую прогулку по точкам!' : 'Здесь пока пусто')}</div>`;
}

function together() {
  const m = mates();
  if (!m.length) return '<h1>Двое</h1><div class="card">Сначала добавь друга во вкладке «Друзья», и здесь появятся общие планы и хотелки.</div>';
  if (!m.includes(partner)) partner = m[0];
  const mine = x => shared(x) && [x.owner_id, x.shared_with].includes(partner);
  return `<h1>Двое ♡</h1><select id="partner" aria-label="С кем">${m.map(id => `<option value="${id}" ${id === partner ? 'selected' : ''}>Я и ${esc(name(id))}</option>`).join('')}</select>
  <div class="head" style="margin-top:20px"><h2>Общие планы</h2><button class="main" data-act="plan">+ План</button></div>${list(S.plans.filter(mine), planCard, 'Общих планов пока нет')}
  <div class="head" style="margin-top:20px"><h2>Общие хотелки</h2><button class="main" data-act="wish">+ Хотелка</button></div><div class="grid">${list(S.wishes.filter(mine), wishCard, 'Общих хотелок пока нет')}</div>
  <h2>Общие места и мероприятия</h2><div class="grid">${list(S.places.filter(mine), placeCard, 'Поделитесь местом из вкладок «Куда сходить» или «Мероприятия»')}</div>`;
}

const person = (f, buttons) => {
  const id = other(f), inner = `${ava(S.people[id])}<div style="text-align:left"><b>${esc(name(id))}</b><div class="mute">@${esc(S.people[id]?.username)}</div></div>`;
  // в профиль можно зайти только к принятым друзьям
  return `<div class="card row">${f.status === 'accepted'
    ? `<button class="plain row grow" data-act="view" data-id="${id}" style="padding:0;border-radius:14px;color:inherit">${inner}<span style="margin-left:auto;font-size:24px">›</span></button>`
    : `<div class="row grow">${inner}</div>`}${buttons}</div>`;
};

function friendProfile(f) {
  const id = other(f), p = S.people[id] || {};
  const together = x => shared(x) && [x.owner_id, x.shared_with].includes(id);
  const part = (title, items, fn, grid) => items.length ? `<h2>${title}</h2>${grid ? '<div class="grid">' : ''}${items.map(fn).join('')}${grid ? '</div>' : ''}` : '';
  const plans = S.plans.filter(together), places = S.places.filter(together);
  // все его хотелки, если он их открыл, иначе только общие
  const wishes = S.wishes.filter(x => together(x) || (p.wishes_public && x.owner_id === id));
  return `<button class="back" data-act="view" data-id="">‹ Друзья</button>
  <div class="card center">${ava(p, 'big')}<h1>${esc(name(id))}</h1><p class="mute">@${esc(p.username)}</p>
  <p style="white-space:pre-line;overflow-wrap:anywhere">${esc(p.bio) || '<span class="mute">Пока ничего о себе не рассказано</span>'}</p></div>
  ${part('Общие планы', plans, planCard)}${part(p.wishes_public ? 'Хотелки' : 'Общие хотелки', wishes, wishCard, true)}${part('Общие места и маршруты', places, placeCard, true)}
  ${plans.length + wishes.length + places.length ? '' : '<p class="mute">Вы пока ничем не делились друг с другом.</p>'}
  <button class="plain" data-act="unfriend" data-id="${f.id}">Удалить из друзей</button>`;
}

function friends() {
  const open = S.friends.find(f => f.status === 'accepted' && other(f) === viewing);
  if (open) return friendProfile(open);
  const inc = S.friends.filter(f => f.status === 'pending' && f.to_id === me);
  const out = S.friends.filter(f => f.status === 'pending' && f.from_id === me);
  const ok = S.friends.filter(f => f.status === 'accepted');
  return `<h1>Друзья</h1><form class="row" id="find"><input name="u" placeholder="username друга" required autocapitalize="off"><button class="main">Добавить</button></form>
  ${inc.length ? '<h2>Заявки тебе</h2>' + inc.map(f => person(f, `<button data-act="accept" data-id="${f.id}">Принять</button><button class="plain" data-act="unfriend" data-id="${f.id}" aria-label="Отклонить">✕</button>`)).join('') : ''}
  ${out.length ? '<h2>Ждём ответа</h2>' + out.map(f => person(f, `<button class="plain" data-act="unfriend" data-id="${f.id}">Отменить</button>`)).join('') : ''}
  <h2>Мои друзья</h2>${list(ok, f => person(f, ''), 'Пока никого. Попроси друга прислать свой username.')}`;
}

function profile() {
  const p = S.profile;
  return `<h1>Профиль</h1><form class="card" id="pf">${ava(p, 'big')}<p class="center mute">@${esc(p.username)}</p>
  <label>Аватарка<input type="file" name="avatar" accept="image/*"></label>
  <label>Ник<input name="nick" maxlength="40" value="${esc(p.nick)}"></label>
  <label>О себе<textarea name="bio" maxlength="300" rows="3">${esc(p.bio)}</textarea></label>
  <label class="row"><input type="checkbox" name="wishes_public" ${p.wishes_public ? 'checked' : ''}>Показывать мои хотелки друзьям</label>
  <button class="main">Сохранить</button></form>
  <button class="soft" data-act="push">Включить уведомления</button> <button class="plain" data-act="logout">Выйти</button>`;
}

function render() {
  const views = { calendar, plans, wishlist, events, places, together, friends, profile };
  const tabs = [['calendar','Календарь'],['plans','Планы'],['wishlist','Wishlist'],['events','Мероприятия'],['places','Куда сходить'],['together','Двое'],['friends','Друзья'],['profile','Профиль']];
  const incoming = S.friends.some(f => f.status === 'pending' && f.to_id === me);
  app.innerHTML = `<header><button class="burger" data-act="menu"><i></i>Меню${incoming ? ' •' : ''}</button></header>
  <div class="shade" data-act="menu"></div>
  <nav><div class="brand">Двое</div>${tabs.map(([k,n]) => `<button class="${k === tab ? 'on' : ''}" data-act="tab" data-tab="${k}">${n}${k === 'friends' && incoming ? ' •' : ''}</button>`).join('')}</nav>
  <main class="wrap">${views[tab]()}</main>`;
  if ($('#partner')) $('#partner').onchange = e => { partner = e.target.value; render(); };
  if ($('#find')) $('#find').onsubmit = addFriend;
  if ($('#pf')) $('#pf').onsubmit = saveProfile;
}

async function addFriend(e) {
  e.preventDefault();
  const u = new FormData(e.target).get('u').trim().replace(/^@/, '');
  const [found] = await run(db.rpc('find_user', { u }));
  if (!found) return toast('Такого username нет');
  if (found.id === me) return toast('Это же твой username');
  if (S.friends.some(f => other(f) === found.id)) return toast('Заявка или дружба уже есть');
  await run(db.from('friendships').insert({ from_id:me, to_id:found.id }));
  toast('Заявка отправлена'); await load(); render();
}

// уменьшаем фото перед загрузкой
async function upload(bucket, file) {
  let img;
  try { img = await createImageBitmap(file); } catch (err) { toast('Это фото не открывается, попробуй JPG или PNG'); throw err; }
  const k = Math.min(1, 1200 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: img.width*k, height: img.height*k });
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0,0,c.width,c.height); x.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85));
  const path = `${me}/${crypto.randomUUID()}.jpg`;
  await run(db.storage.from(bucket).upload(path, blob, { contentType:'image/jpeg' }));
  return path;
}

async function saveProfile(e) {
  e.preventDefault();
  const f = new FormData(e.target), row = { nick: f.get('nick').trim(), bio: f.get('bio').trim() };
  // пока колонки в базе нет, не отправляем её, чтобы профиль всё равно сохранялся
  if ('wishes_public' in S.profile) row.wishes_public = f.has('wishes_public');
  if (f.get('avatar')?.size) row.avatar_url = db.storage.from('avatars').getPublicUrl(await upload('avatars', f.get('avatar'))).data.publicUrl;
  await run(db.from('profiles').update(row).eq('id', me));
  await load(); render(); toast('Сохранено');
}

function toPlan(id) {
  const x = S.places.find(i => i.id === id);
  if (!x) return;
  const note = [x.address && 'Адрес: ' + x.address, x.price && 'Стоимость: ' + x.price, x.route && 'Маршрут: ' + x.route, x.link, x.note].filter(Boolean).join('\n');
  const friend = shared(x) ? (x.owner_id === me ? x.shared_with : x.owner_id) : null;
  edit('plan', null, { owner_id:me, title:x.title, note, date:x.date || iso(new Date()), time:x.time, shared_with:friend });
}

const pointInput = (v = '') => `<div class="row point"><input name="point" maxlength="120" value="${esc(v)}" placeholder="Например: Москва, Парк Горького" aria-label="Точка маршрута"><button type="button" class="plain" value="unpoint" aria-label="Убрать точку">✕</button></div>`;

function edit(kind, id, preset) {
  const table = { plan:'plans', wish:'wishes', place:'places' }[kind];
  const found = S[table].find(i => i.id === id);
  const placeKind = found?.kind || (tab === 'events' ? 'event' : section);
  const x = found || preset || { owner_id:me, date: kind === 'place' ? '' : tab === 'calendar' ? day : iso(new Date()), shared_with: tab === 'together' ? partner : null };
  const own = x.owner_id === me;
  const lead = x.remind_at ? Math.round((new Date(`${x.date}T${x.time || '09:00'}`) - new Date(x.remind_at)) / 60000) : '';
  const opts = [['','Без напоминания'],[0,'В момент события'],[10,'За 10 минут'],[60,'За час'],[1440,'За день']];
  if (lead !== '' && !opts.some(o => o[0] === lead)) opts.push([lead, `За ${lead} мин`]);
  dlg.innerHTML = `<form><h3>${id ? 'Изменить' : { plan:'Новый план', wish:'Новая хотелка', place: placeKind === 'event' ? 'Новое мероприятие' : placeKind === 'walk' ? 'Новый маршрут' : 'Новое место' }[kind]}</h3>
  <label>Название<input name="title" required maxlength="120" value="${esc(x.title)}"></label>
  ${kind === 'plan' ? `<div class="row"><label class="grow">Дата<input type="date" name="date" required value="${x.date}"></label><label class="grow">Время<input type="time" name="time" value="${x.time?.slice(0,5) || ''}"></label></div>
  <label>Напоминание (без времени отсчёт от 09:00)<select name="lead">${opts.map(([v,t]) => `<option value="${v}" ${v === lead ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`
  : kind === 'place' ? `${placeKind === 'walk' ? '' : `<label>Адрес<input name="address" maxlength="300" value="${esc(x.address)}"></label>`}
  <label>Стоимость (если есть)<input name="price" maxlength="60" value="${esc(x.price)}"></label>
  ${placeKind === 'event' ? `<div class="row"><label class="grow">Дата<input type="date" name="date" value="${x.date || ''}"></label><label class="grow">Время<input type="time" name="time" value="${x.time?.slice(0,5) || ''}"></label></div>` : ''}
  ${placeKind === 'walk' ? `<label>Точки маршрута по порядку (лучше с городом)</label><div id="points">${[...points(x), ...Array(Math.max(0, 2 - points(x).length)).fill('')].map(pointInput).join('')}</div><button type="button" class="soft" value="point">+ Точка</button>` : ''}
  <label>Ссылка (если есть)<input name="link" type="url" placeholder="https://" value="${esc(x.link)}"></label>`
  : `<label>Ссылка (если есть)<input name="link" type="url" placeholder="https://" value="${esc(x.link)}"></label><label>Фото<input type="file" name="photo" accept="image/*"></label>`}
  <label>Заметка<textarea name="note" rows="2">${esc(x.note)}</textarea></label>
  ${own ? `<label>Поделиться<select name="shared_with"><option value="">Только я</option>${mates().map(m => `<option value="${m}" ${x.shared_with === m ? 'selected' : ''}>Вместе с ${esc(name(m))}</option>`).join('')}</select></label>` : ''}
  <div class="row"><button class="main">Сохранить</button><button type="button" class="plain" value="close">Отмена</button><span class="grow"></span>${id && own ? '<button type="button" class="plain" value="del">Удалить</button>' : ''}</div></form>`;
  const form = $('form', dlg);
  $('[value=close]', dlg).onclick = () => dlg.close();
  if ($('[value=point]', dlg)) {
    $('[value=point]', dlg).onclick = () => { $('#points', dlg).insertAdjacentHTML('beforeend', pointInput()); $('#points .point:last-child input', dlg).focus(); };
    $('#points', dlg).onclick = e => { if (e.target.value === 'unpoint') e.target.closest('.point').remove(); };
  }
  if ($('[value=del]', dlg)) $('[value=del]', dlg).onclick = async () => {
    if (!confirm('Удалить?')) return;
    await run(db.from(table).delete().eq('id', id)); dlg.close(); await load(); render();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = $('.main', form); btn.disabled = true;
    try {
      const f = new FormData(form), row = { title: f.get('title').trim(), note: f.get('note').trim() };
      if (!row.title) return toast('Напиши название');
      if (own) row.shared_with = f.get('shared_with') || null;
      if (kind === 'plan') {
        row.date = f.get('date'); row.time = f.get('time') || null;
        const l = f.get('lead');
        row.remind_at = l === '' ? null : new Date(new Date(`${row.date}T${row.time || '09:00'}`) - l * 60000).toISOString();
        day = row.date; month = new Date(day + 'T12:00');
      } else {
        row.link = f.get('link').trim() || null;
        if (row.link && !/^https?:\/\//i.test(row.link)) return toast('Ссылка должна начинаться с http');
        if (kind === 'wish' && f.get('photo')?.size) row.photo_path = await upload('wishes', f.get('photo'));
        if (kind === 'place') {
          row.kind = placeKind;
          if (f.has('address')) row.address = f.get('address').trim(); row.price = f.get('price').trim();
          if (placeKind === 'walk') row.route = f.getAll('point').map(s => s.trim()).filter(Boolean).join('\n');
          if (f.has('date')) { row.date = f.get('date') || null; row.time = f.get('time') || null; }
        }
      }
      await run(id ? db.from(table).update(row).eq('id', id) : db.from(table).insert(row));
      dlg.close(); await load(); render();
      if (preset) toast('Добавлено в планы');
    } finally { btn.disabled = false; }
  };
  dlg.showModal();
}

async function enablePush() {
  if (!('PushManager' in window) || !('Notification' in window)) return toast('На iPhone сначала добавь приложение на экран «Домой» и открой с него');
  if (await Notification.requestPermission() !== 'granted') return toast('Уведомления не разрешены в настройках');
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
  const sub = (await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:key })).toJSON();
  await run(db.rpc('save_push', { e:sub.endpoint, k:sub.keys.p256dh, a:sub.keys.auth }));
  toast('Уведомления включены');
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const { act, id } = b.dataset;
  if (act === 'menu') return document.body.classList.toggle('menu');
  if (act === 'tab' || act === 'logout') document.body.classList.remove('menu');
  if (act === 'forgot') return forgotScreen();
  if (act === 'back') { signup = false; return authScreen(); }
  if (act === 'switch') { signup = !signup; return authScreen(); }
  if (act === 'plan' || act === 'wish' || act === 'place') return edit(act, id);
  if (act === 'toplan') return toPlan(id);
  if (act === 'view') { viewing = id || null; scrollTo(0, 0); }
  if (act === 'section') section = b.dataset.section || null;
  if (act === 'push') return enablePush().catch(err => toast('Не получилось: ' + err.message));
  if (act === 'logout') {
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
    if (sub) { await db.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
    return db.auth.signOut();
  }
  if (act === 'tab') { tab = b.dataset.tab; section = null; viewing = null; await load(); }
  if (act === 'day') day = b.dataset.day;
  if (act === 'month') month = new Date(month.getFullYear(), month.getMonth() + Number(b.dataset.step), 1);
  if (act === 'accept') { await run(db.from('friendships').update({ status:'accepted' }).eq('id', id)); await load(); }
  if (act === 'unfriend') { if (!confirm('Точно?')) return; await run(db.from('friendships').delete().eq('id', id)); await load(); }
  render();
});
document.addEventListener('change', async e => {
  const t = e.target.dataset.done; if (!t) return;
  await run(db.from(t).update({ done:e.target.checked }).eq('id', e.target.dataset.id));
  await load(); render();
});
