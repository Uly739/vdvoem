"use strict";
const COLORS = ["berry", "sky", "orchid", "sunset", "mint", "lime"];
const EMOJI = ["✨","💧","🏃","🧘","📚","🌙","🥗","💪","🚶","🧹","💊","🎨","🗣️","💰","📵","🎬","🍳","🌷","💌","🏕️"];
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));

// память телефона
const mem = {
  get(k) { try { return JSON.parse(localStorage.getItem("vdvoem." + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem("vdvoem." + k, JSON.stringify(v)); } catch { /* без сохранения */ } },
  del(k) { try { localStorage.removeItem("vdvoem." + k); } catch { /* нечего удалять */ } },
};

let session = mem.get("session"); // { u: адрес сервера, t: личный ключ }
let data = mem.get("data");
let checks = new Set(data?.checks || []);
let tab = "today", pending = 0, offline = false;
let picked = null; // выбранный день, null = сегодня
let monthShown = null;
let widgetCode = "";
let swReg = null;

// ---------- даты ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => iso(new Date());
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d || 1); };
const shift = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const fmt = (s, o) => new Intl.DateTimeFormat("ru-RU", o).format(parse(s));

// ---------- коды ----------
function pack(o) {
  const bytes = new TextEncoder().encode(JSON.stringify(o));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unpack(code) {
  try {
    const s = atob(code.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0))));
  } catch { return null; }
}

// ---------- сервер ----------
async function call(action, payload = {}, url = session?.u) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  let res, json;
  try {
    res = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
      body: JSON.stringify({ action, token: session?.t, ...payload }),
    });
    json = await res.json();
  } catch { throw new Error("Нет связи с сервером. Проверьте интернет и адрес."); }
  finally { clearTimeout(timer); }
  if (!res.ok || json.error) throw new Error(json.error || "Сервер ответил ошибкой. Проверьте адрес и настройки.");
  return json;
}

async function sync(force) {
  if (!session || pending) return;
  try {
    const r = await call("sync", { version: force ? null : data?.version });
    if (pending) return;
    const wasOffline = offline;
    offline = false;
    if (!r.unchanged) {
      data = r; checks = new Set(r.checks); mem.set("data", r); render();
    } else if (wasOffline) render();
  } catch (e) {
    if (!offline) { offline = true; toast(e.message); render(); }
  }
}

async function act(action, payload, done) {
  pending++;
  try {
    const r = await call(action, payload);
    if (done) toast(done);
    return r;
  } catch (e) { toast(e.message); return null; }
  finally { pending--; await sync(true); }
}

// ---------- расчёты ----------
const meId = () => data.me;
const me = () => data.members.find((m) => m.id === data.me);
const partner = () => data.members.find((m) => m.id !== data.me);
const applies = (i, id) => i.for === "both" || i.for === id;
const habitOn = (i, d) => i.kind === "habit" && i.start <= d && (!i.end || d < i.end);
const has = (i, id, d) => checks.has(`${i.id}|${id}|${d}`);
const taskDate = (i, id) => [...checks].find((k) => k.startsWith(`${i.id}|${id}|`))?.split("|")[2];
const doneFor = (i, id, d) => (i.kind === "task" ? Boolean(taskDate(i, id)) : has(i, id, d));
const itemsOn = (d) => data.items.filter((i) => habitOn(i, d) || (i.kind === "task" && i.month === d.slice(0, 7)));

function dayStats(id, d) {
  const h = data.items.filter((i) => applies(i, id) && habitOn(i, d));
  const t = data.items.filter((i) => applies(i, id) && i.kind === "task" && i.month === d.slice(0, 7));
  return { done: h.filter((i) => has(i, id, d)).length, total: h.length, tDone: t.filter((i) => taskDate(i, id)).length, tTotal: t.length };
}
function streak(i, id) {
  let d = today(), n = 0;
  if (!has(i, id, d)) d = shift(d, -1); // сегодня ещё не поздно
  while (has(i, id, d)) { n++; d = shift(d, -1); }
  return n;
}
function plural(n, one, few, many) {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
}

// ---------- экраны ----------
const pct = (done, total) => (total ? Math.round((done / total) * 100) : 0);

// две пересекающиеся орбиты: слева я, справа партнёр
function orbits(a, b, center, note) {
  const left = a ? `<div class="sphere left c-${a.color}"></div><div class="who left">${esc(a.name)} · ${a.value}<small>${a.sub}</small></div>` : "";
  const right = b
    ? `<div class="sphere right c-${b.color}"></div><div class="who right">${esc(b.name)} · ${b.value}<small>${b.sub}</small></div>`
    : `<button class="sphere right ghost" data-do="invite" aria-label="Пригласить партнёра: скопировать код"></button><div class="who right">пригласить<small>нажмите на круг</small></div>`;
  return `<div class="orbits">${left}${right}<div class="core"><b>${center}</b><span>${note}</span></div></div>`;
}

function headline(d) {
  const a = dayStats(meId(), d);
  const b = partner() ? dayStats(partner().id, d) : null;
  const full = (s) => s && s.total > 0 && s.done === s.total;
  if (!a.total && !a.tTotal) return "начнём с первой<br>привычки";
  if (full(a) && full(b)) return "мы совпали<br>полностью";
  if (full(a)) return "у тебя всё готово,<br>красота";
  if (full(b)) return `${esc(partner().name)} уже всё,<br>твоя очередь`;
  if (b && a.total && b.total && pct(a.done, a.total) >= 50 && pct(b.done, b.total) >= 50) return "мы почти<br>совпали";
  return a.done ? "хорошее начало,<br>продолжаем" : "новый день,<br>начнём?";
}

function dot(i, member, d, isMe) {
  if (!member || !applies(i, member.id)) return `<span class="slot" aria-hidden="true"></span>`;
  const done = doneFor(i, member.id, d);
  const cls = `slot dot c-${member.color} ${done ? "on" : ""}`;
  if (!isMe) return `<span class="${cls}" role="img" aria-label="${esc(member.name)}: ${done ? "выполнено" : "ещё не выполнено"}"></span>`;
  const locked = i.kind === "task" && d.slice(0, 7) !== i.month;
  return `<button class="${cls}" data-do="toggle" data-id="${i.id}" ${locked ? "disabled" : ""} aria-label="Отметить «${esc(i.title)}»" aria-pressed="${done}"></button>`;
}

function itemRow(i, d) {
  const other = partner();
  const owner = applies(i, meId()) ? meId() : i.for;
  const bits = [];
  if (i.kind === "task") bits.push("на месяц");
  else { const n = streak(i, owner); bits.push(n > 1 ? `${n} ${plural(n, "день", "дня", "дней")} подряд` : "каждый день"); }
  if (i.for === "both" && other) {
    const mine = doneFor(i, meId(), d), theirs = doneFor(i, other.id, d);
    if (mine && theirs) bits.push("готово у обоих");
    else if (mine) bits.push(`ждём: ${esc(other.name)}`);
    else if (theirs) bits.push("теперь твоя очередь");
  }
  return `<div class="item">
    <button class="info" data-do="item" data-id="${i.id}"><b>${esc(i.title)}</b><span>${bits.join(" · ")}</span></button>
    ${dot(i, me(), d, true)}${other ? dot(i, other, d, false) : ""}
  </div>`;
}

function viewToday() {
  const d = picked || today();
  const week = [...Array(7)].map((_, n) => shift(today(), n - 6)).map((x) =>
    `<button class="day ${x === d ? "on" : ""}" data-do="day" data-day="${x}">${fmt(x, { weekday: "short" })}<b>${parse(x).getDate()}</b></button>`).join("");
  const other = partner();
  const mineStats = dayStats(meId(), d);
  const theirStats = other ? dayStats(other.id, d) : null;
  const done = mineStats.done + (theirStats?.done || 0);
  const total = mineStats.total + (theirStats?.total || 0);
  const side = (m, st) => m && { name: m.name, color: m.color, value: st.total ? pct(st.done, st.total) + "%" : "—", sub: `задания ${st.tDone}/${st.tTotal}` };

  const order = (list) => [...list.filter((i) => i.kind === "habit"), ...list.filter((i) => i.kind === "task")];
  const all = itemsOn(d);
  const groups = [["вместе", all.filter((i) => i.for === "both")], ["мои", all.filter((i) => i.for === meId())]];
  if (other) groups.push([esc(other.name), all.filter((i) => i.for === other.id)]);
  const columns = `<div class="columns"><span>${esc(me().name)}</span>${other ? `<span>${esc(other.name)}</span>` : ""}</div>`;
  const list = groups.filter(([, items]) => items.length).map(([title, items]) =>
    `<section><div class="grouphead"><h2>${title}</h2>${columns}</div>${order(items).map((i) => itemRow(i, d)).join("")}</section>`).join("");

  return `
    <p class="dim small center">${d === today() ? "сегодня, " : ""}${fmt(d, { day: "numeric", month: "long" })}${offline ? " · нет связи" : ""}</p>
    <h1 class="center">${headline(d)}</h1>
    ${orbits(side(me(), mineStats), side(other, theirStats), total ? pct(done, total) + "%" : "—", other ? "вместе" : "за день")}
    ${other ? `<div class="pokes"><button data-do="poke" data-kind="love">сердечко</button><button data-do="poke" data-kind="cheer">болею за тебя</button><button data-do="poke" data-kind="nudge">напомнить</button></div>` : ""}
    <div class="week">${week}</div>
    ${list || `<div class="empty"><p>Здесь пока пусто</p><p class="dim small">Нажмите «+», чтобы добавить привычку или задание</p></div>`}`;
}

function viewMonth() {
  const m = monthShown || today().slice(0, 7);
  const first = parse(m + "-01");
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const days = [...Array(count)].map((_, n) => `${m}-${String(n + 1).padStart(2, "0")}`);
  const people = [me(), partner()].filter(Boolean);
  const cells = days.map((d) => {
    const planets = d > today() ? "" : people.map((p, n) => {
      const st = dayStats(p.id, d);
      return st.total && st.done ? `<i class="${n ? "r" : "l"} c-${p.color}" style="opacity:${(0.25 + 0.75 * (st.done / st.total)).toFixed(2)}"></i>` : "";
    }).join("");
    return `<div class="cell ${d === today() ? "today" : ""} ${d > today() ? "future" : ""}">${planets}<span>${Number(d.slice(8))}</span></div>`;
  }).join("");
  const row = (p, done, total, label) =>
    `<div class="row c-${p.color}"><span>${esc(p.name)}</span><div class="bar"><i style="width:${total ? (done / total) * 100 : 0}%"></i></div><span>${label}</span></div>`;

  const sums = people.map((p) => {
    let done = 0, total = 0;
    for (const d of days.filter((x) => x <= today())) { const st = dayStats(p.id, d); done += st.done; total += st.total; }
    const tasks = data.items.filter((i) => i.kind === "task" && i.month === m && applies(i, p.id));
    return { name: p.name, color: p.color, done, total, value: total ? pct(done, total) + "%" : "—", sub: `задания ${tasks.filter((i) => taskDate(i, p.id)).length}/${tasks.length}` };
  });
  const allDone = sums.reduce((n, x) => n + x.done, 0), allTotal = sums.reduce((n, x) => n + x.total, 0);

  const habits = data.items.filter((i) => i.kind === "habit" && days.some((d) => habitOn(i, d)));
  const habitRows = habits.map((i) => `<div class="stat"><b>${esc(i.title)}</b>${people.filter((p) => applies(i, p.id)).map((p) => {
    const active = days.filter((d) => habitOn(i, d) && d <= today());
    const n = active.filter((d) => has(i, p.id, d)).length;
    return row(p, n, active.length, `${n}/${active.length}`);
  }).join("")}</div>`).join("");

  const tasks = data.items.filter((i) => i.kind === "task" && i.month === m);
  const taskRows = tasks.map((i) => `<div class="stat"><b>${esc(i.title)}</b>${people.filter((p) => applies(i, p.id)).map((p) => {
    const when = taskDate(i, p.id);
    return row(p, when ? 1 : 0, 1, when ? "✓" : "—");
  }).join("")}</div>`).join("");

  return `
    <div class="monthbar">
      <button class="round" data-do="month" data-step="-1" aria-label="Предыдущий месяц">‹</button>
      <h1>${fmt(m + "-01", { month: "long" })}</h1>
      <button class="round" data-do="month" data-step="1" aria-label="Следующий месяц">›</button>
    </div>
    ${orbits(sums[0], sums[1], allTotal ? pct(allDone, allTotal) + "%" : "—", "привычки за месяц")}
    <div class="cal">${["пн","вт","ср","чт","пт","сб","вс"].map((w) => `<div class="wd">${w}</div>`).join("")}${"<div></div>".repeat((first.getDay() + 6) % 7)}${cells}</div>
    <p class="dim small center legend">чем ярче круг, тем больше сделано за день</p>
    <section><h2>задания на месяц</h2>${taskRows || `<p class="dim small">На этот месяц заданий нет</p>`}</section>
    <section><h2>привычки</h2>${habitRows || `<p class="dim small">Привычек пока нет</p>`}</section>`;
}

const swatches = (selected, name) => `<div class="chips swatches" data-group="${name}">${COLORS.map((c) =>
  `<button type="button" class="c-${c} ${c === selected ? "on" : ""}" data-do="chip" data-v="${c}" aria-label="цвет ${c}"></button>`).join("")}</div>`;

function viewSettings() {
  const m = me();
  const permission = "Notification" in window ? Notification.permission : "unsupported";
  return `<h1>мы</h1>
    <h2>уведомления</h2>
    <div class="panel">
      <p class="small dim">${permission === "granted" && m.pushOn ? "Включены на вашем телефоне ✓" : permission === "denied" ? "Запрещены. Разрешите в Настройки → Уведомления → вдвоём." : permission === "unsupported" ? "Работают только в приложении, добавленном на экран «Домой» (iOS 16.4 и новее)." : "Сообщим, когда партнёр что-то выполнил или добавил."}</p>
      <button class="primary" data-do="push-on">Включить уведомления</button>
      <button class="secondary" data-do="push-test">Прислать пробное</button>
      <label for="remind">Вечернее напоминание (пусто = выключено)</label>
      <input class="field" id="remind" type="time" value="${esc(m.remind || "")}">
    </div>
    <h2>виджет</h2>
    <div class="panel">
      <ol class="steps small"><li>Установите бесплатное приложение <b>Scriptable</b> из App Store</li><li>Скопируйте код кнопкой ниже</li><li>В Scriptable нажмите «+», вставьте код, назовите «вдвоём»</li><li>Добавьте на экран виджет Scriptable (средний)</li><li>Удерживайте виджет → «Изменить виджет» → Script: «вдвоём»</li></ol>
      <button class="secondary" data-do="copy-widget">Скопировать код виджета</button>
    </div>
    <h2>профиль</h2>
    <div class="panel">
      <label for="myname">Имя</label><input class="field" id="myname" maxlength="24" value="${esc(m.name)}">
      <label>Мой цвет</label>${swatches(m.color, "mycolor")}
      <button class="secondary" data-do="save-profile">Сохранить</button>
    </div>
    <h2>доступ</h2>
    <div class="panel">
      ${partner() ? "" : `<button class="primary" data-do="invite">Скопировать приглашение</button>`}
      <button class="secondary" data-do="mycode">Скопировать мой личный код входа</button>
      <p class="small dim" style="margin-top:10px">Сохраните личный код в «Избранном» Telegram: он вернёт доступ после переустановки. Никому его не отправляйте.</p>
      <button class="secondary danger" data-do="logout">Выйти на этом телефоне</button>
    </div>`;
}

// ---------- вход ----------
let step = "start";
function viewWelcome() {
  const installed = window.navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const hero = `<div class="hero"><div class="orbits mini" aria-hidden="true"><div class="sphere left c-berry"></div><div class="sphere right c-sky"></div></div><h1>вдвоём</h1><p class="dim">привычки и задания на двоих</p></div>`;
  if (iphone && !installed) {
    return `${hero}<div class="panel"><b>Сначала установите приложение</b><ol class="steps"><li>Откройте эту страницу в Safari</li><li>Нажмите «Поделиться» (иногда он спрятан под «…»)</li><li>Выберите «На экран “Домой”»</li><li>Откройте «вдвоём» с экрана и войдите уже там</li></ol></div>`;
  }
  const profile = `<label for="name">Ваше имя</label><input class="field" id="name" maxlength="24" autocomplete="given-name"><label>Ваш цвет</label>${swatches(step === "join" ? "sky" : "berry", "color")}`;
  if (step === "create") {
    return `${hero}<div class="panel"><label for="url">Адрес сервера (из инструкции)</label><input class="field" id="url" type="url" inputmode="url" autocapitalize="off" autocorrect="off" placeholder="https://….supabase.co/functions/v1/api">${profile}<button class="primary" data-do="create">Создать нашу пару</button><button class="secondary" data-do="step" data-step="start">Назад</button></div>`;
  }
  if (step === "join") {
    return `${hero}<div class="panel"><label for="code">Код-приглашение</label><input class="field" id="code" autocapitalize="off" autocorrect="off">${profile}<button class="primary" data-do="join">Присоединиться</button><button class="secondary" data-do="step" data-step="start">Назад</button></div>`;
  }
  if (step === "restore") {
    return `${hero}<div class="panel"><label for="code">Личный код входа</label><input class="field" id="code" autocapitalize="off" autocorrect="off"><button class="primary" data-do="restore">Войти</button><button class="secondary" data-do="step" data-step="start">Назад</button></div>`;
  }
  return `${hero}<button class="primary" data-do="step" data-step="join">У меня есть приглашение</button><button class="secondary" data-do="step" data-step="create">Создать пару (первый телефон)</button><button class="secondary" data-do="step" data-step="restore">Войти по личному коду</button>`;
}

function render() {
  const ready = session && data;
  $("#nav").hidden = !ready;
  const focused = document.activeElement;
  if (focused && focused.tagName === "INPUT" && $("#view").contains(focused)) return; // не сбиваем ввод
  if (!ready) { $("#view").innerHTML = session ? `<p class="center dim" style="padding-top:40vh">загружаем…</p><button class="secondary" data-do="logout">Выйти</button>` : viewWelcome(); return; }
  $("#view").innerHTML = tab === "today" ? viewToday() : tab === "month" ? viewMonth() : viewSettings();
  $("#nav").innerHTML = `<div class="tabs">${[["today","сегодня"],["month","месяц"],["settings","мы"]].map(([k, t]) => `<button class="${tab === k ? "on" : ""}" data-do="tab" data-t="${k}">${t}</button>`).join("")}</div><button class="plus" data-do="new" aria-label="Добавить">+</button>`;
}

// ---------- шторки ----------
function openSheet(html) { $("#sheet").innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`; $("#sheet").hidden = false; }
function closeSheet() { $("#sheet").hidden = true; $("#sheet").innerHTML = ""; }
const head = (t) => `<header><h1 style="font-size:26px">${t}</h1><button class="round" data-do="close" aria-label="Закрыть">×</button></header>`;
const seg = (name, options, selected) => `<div class="seg" data-group="${name}">${options.map(([v, t]) => `<button type="button" class="${v === selected ? "on" : ""}" data-do="chip" data-v="${v}">${t}</button>`).join("")}</div>`;
const chosen = (name) => document.querySelector(`[data-group="${name}"] .on`)?.dataset.v;

function newSheet() {
  const other = partner();
  const whom = [["me", "Мне"], ["both", "Обоим"]];
  if (other) whom.push(["partner", esc(other.name)]);
  const m = today().slice(0, 7);
  const next = shift(m + "-28", 5).slice(0, 7);
  openSheet(`${head("новое")}
    <input class="field" id="title" maxlength="60" placeholder="Например, 30 минут английского">
    ${seg("kind", [["habit", "Привычка"], ["task", "Задание на месяц"]], "habit")}
    ${seg("for", whom, "me")}
    <div id="when" hidden><label>На какой месяц</label>${seg("month", [[m, fmt(m + "-01", { month: "long" })], [next, fmt(next + "-01", { month: "long" })]], m)}</div>
    <label>Значок (виден в уведомлениях и виджете)</label><div class="chips" data-group="emoji">${EMOJI.map((e, n) => `<button type="button" class="${n ? "" : "on"}" data-do="chip" data-v="${e}">${e}</button>`).join("")}</div>
    <button class="primary" data-do="add">Добавить</button>`);
}

// ---------- уведомления ----------
async function enablePush() {
  if (!swReg || !("PushManager" in window) || !("Notification" in window)) return toast("Откройте приложение с экрана «Домой»: из браузера уведомления не включаются");
  const permission = await Notification.requestPermission(); // только по нажатию
  if (permission !== "granted") { render(); return toast("Уведомления не разрешены"); }
  try {
    await navigator.serviceWorker.ready;
    const raw = atob(data.vapidKey.replace(/-/g, "+").replace(/_/g, "/"));
    const sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
    await act("subscribe", { subscription: sub.toJSON() }, "Уведомления включены");
  } catch (e) { toast("Не получилось включить: " + e.message); }
}

let toastTimer;
function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 3500);
}
async function copy(value, message) {
  try { await navigator.clipboard.writeText(value); toast(message); }
  catch { openSheet(`${head("скопируйте")}<input class="field" readonly value="${esc(value)}" onfocus="this.select()">`); }
}

async function enter(action, url, payload) {
  const r = await call(action, { ...payload, tz: TZ, token: undefined }, url);
  session = { u: url, t: r.token }; mem.set("session", session);
  await sync(true); render();
}

async function onClick(el) {
  const a = el.dataset.do;
  const val = (id) => $("#" + id)?.value.trim() || "";
  if (a === "chip") {
    const group = el.closest("[data-group]");
    group.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === el));
    if (group.dataset.group === "kind") $("#when").hidden = el.dataset.v !== "task";
    return;
  }
  document.activeElement?.blur?.(); // на iPhone кнопка сама не убирает клавиатуру
  if (a === "step") { step = el.dataset.step; return render(); }
  if (a === "create" || a === "join" || a === "restore") {
    el.disabled = true;
    try {
      if (a === "create") {
        const url = val("url").replace(/\/+$/, "");
        if (!/^https:\/\//.test(url)) throw new Error("Адрес должен начинаться с https://");
        await enter("create", url, { name: val("name"), color: chosen("color"), appUrl: location.origin + location.pathname });
      } else {
        const c = unpack(val("code"));
        if (!c?.u || !/^https:\/\//.test(c.u)) throw new Error("Код скопирован не полностью или неверный");
        if (a === "join") {
          if (!c.i) throw new Error("Это не код-приглашение");
          await enter("join", c.u, { invite: c.i, name: val("name"), color: chosen("color") });
        } else {
          if (!c.t) throw new Error("Это не личный код входа");
          await call("sync", { token: c.t }, c.u);
          session = { u: c.u, t: c.t }; mem.set("session", session);
          await sync(true); render();
        }
      }
    } catch (e) { toast(e.message); el.disabled = false; }
    return;
  }
  if (a === "close") return closeSheet();
  if (a === "logout") {
    if (!confirm("Выйти? Для возврата понадобится личный код входа.")) return;
    mem.del("session"); mem.del("data"); session = data = null; step = "start"; closeSheet(); return render();
  }
  if (!data) return;
  if (a === "tab") { tab = el.dataset.t; scrollTo(0, 0); render(); if (tab === "settings") loadWidget(); return; }
  if (a === "day") { picked = el.dataset.day === today() ? null : el.dataset.day; return render(); }
  if (a === "month") { const m = monthShown || today().slice(0, 7); monthShown = shift(m + (el.dataset.step > 0 ? "-28" : "-01"), el.dataset.step > 0 ? 5 : -1).slice(0, 7); return render(); }
  if (a === "new") return newSheet();
  if (a === "add") {
    const item = { title: val("title"), kind: chosen("kind"), for: chosen("for"), month: chosen("kind") === "task" ? chosen("month") : undefined, emoji: chosen("emoji") };
    if (!item.title) return toast("Напишите название");
    el.disabled = true;
    if (await act("addItem", { item }, "Добавлено")) closeSheet(); else el.disabled = false;
    return;
  }
  if (a === "toggle") {
    const i = data.items.find((x) => x.id === el.dataset.id);
    const d = picked || today();
    const was = doneFor(i, meId(), d);
    const date = was && i.kind === "task" ? taskDate(i, meId()) : d;
    // сразу показываем результат, потом отправляем
    if (was) checks.delete(`${i.id}|${meId()}|${date}`); else checks.add(`${i.id}|${meId()}|${date}`);
    render(); navigator.vibrate?.(15);
    return void act("toggle", { id: i.id, date, done: !was });
  }
  if (a === "item") {
    const i = data.items.find((x) => x.id === el.dataset.id);
    const allowed = i.by === meId() || applies(i, meId());
    return openSheet(`${head(esc(i.emoji) + " " + esc(i.title))}<p class="dim small">${i.kind === "task" ? "Задание на " + fmt(i.month + "-01", { month: "long" }) : "Ежедневная привычка с " + fmt(i.start, { day: "numeric", month: "long" })}${i.for === "both" ? " · общее" : ""}</p>${allowed ? `<button class="secondary danger" data-do="remove" data-id="${i.id}">${i.for === "both" ? "Удалить у обоих" : "Удалить"}</button>` : `<p class="small dim">Это личная запись партнёра</p>`}`);
  }
  if (a === "remove") {
    if (!confirm("Точно удалить? История привычки за прошлые дни сохранится.")) return;
    closeSheet(); return void act("removeItem", { id: el.dataset.id }, "Удалено");
  }
  if (a === "poke") {
    const r = await act("poke", { kind: el.dataset.kind });
    if (r) toast(r.delivered ? "Отправлено 💗" : "У партнёра пока не включены уведомления");
    return;
  }
  if (a === "invite") return copy(pack({ u: session.u, i: data.invite }), "Приглашение скопировано, отправьте его партнёру");
  if (a === "mycode") return copy(pack(session), "Личный код скопирован");
  if (a === "push-on") return enablePush();
  if (a === "push-test") return void act("testPush", {}, "Отправлено, ждите уведомление");
  if (a === "save-profile") return void act("settings", { name: val("myname"), color: chosen("mycolor") }, "Сохранено");
  if (a === "copy-widget") {
    if (!widgetCode) await loadWidget();
    if (!widgetCode) return toast("Не удалось загрузить код виджета");
    return copy(widgetCode, "Код виджета скопирован. Он личный, никому не отправляйте.");
  }
}

async function loadWidget() {
  try {
    const r = await fetch("widget.js");
    if (r.ok) widgetCode = (await r.text()).replace("__URL__", () => session.u).replace("__TOKEN__", () => session.t);
  } catch { /* попробуем при нажатии */ }
}

document.addEventListener("click", (e) => {
  if (e.target.id === "sheet") return closeSheet();
  const el = e.target.closest("[data-do]");
  if (el && !el.disabled) onClick(el);
});
document.addEventListener("change", (e) => {
  if (e.target.id === "remind") { const v = e.target.value; e.target.blur(); act("settings", { remind: v, tz: TZ }, v ? "Напомним в " + v : "Напоминание выключено"); }
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && session) { render(); sync(); } });
setInterval(() => { if (!document.hidden) sync(); }, 15000);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").then((r) => { swReg = r; }).catch(() => {});
  navigator.serviceWorker.addEventListener("message", () => sync());
}
render();
if (session) sync(true).then(() => { if (data && me().tz !== TZ) call("settings", { tz: TZ }).catch(() => {}); });
