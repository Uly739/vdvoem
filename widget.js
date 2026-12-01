// Виджет «вдвоём» для Scriptable. Внутри личный ключ — не пересылайте этот код.
const URL_API = "__URL__";
const TOKEN = "__TOKEN__";

// [светлый тон, насыщенный центр] — как орбиты в приложении
const PALETTE = {
  berry: ["#ff5fc0", "#ff0f7b"], sky: ["#5ccfff", "#2f55ff"], orchid: ["#c98cff", "#7b2ff0"],
  sunset: ["#ffb23e", "#ff3d2e"], mint: ["#6dffb0", "#079a68"], lime: ["#e4ff4d", "#46a81f"],
};

const fm = FileManager.local();
const cache = fm.joinPath(fm.documentsDirectory(), "vdvoem-widget.json");

async function load() {
  try {
    const req = new Request(URL_API);
    req.method = "POST";
    req.headers = { "Content-Type": "application/json" };
    req.body = JSON.stringify({ action: "widget", token: TOKEN });
    req.timeoutInterval = 12;
    const data = await req.loadJSON();
    if (data.error) throw new Error(data.error);
    data.at = Date.now();
    fm.writeString(cache, JSON.stringify(data));
    return data;
  } catch (e) {
    return fm.fileExists(cache) ? JSON.parse(fm.readString(cache)) : null;
  }
}

// мягкий светящийся круг из множества полупрозрачных слоёв
function sphere(ctx, cx, cy, radius, name) {
  const [light, deep] = PALETTE[name] || PALETTE.berry;
  const layers = (color, from, to, count, alpha) => {
    ctx.setFillColor(new Color(color, alpha));
    for (let i = 0; i < count; i++) {
      const r = from - ((from - to) * i) / count;
      ctx.fillEllipse(new Rect(cx - r, cy - r, r * 2, r * 2));
    }
  };
  layers(light, radius, radius * 0.55, 22, 0.11);
  layers(deep, radius * 0.6, radius * 0.05, 16, 0.09);
}

function label(ctx, value, y, height, font, color) {
  ctx.setFont(font);
  ctx.setTextColor(color);
  ctx.drawTextInRect(value, new Rect(0, y, ctx.size.width, height));
}

const share = (p) => (p.total ? Math.round((p.done / p.total) * 100) + "%" : "—");

function orbits(me, partner, width, height) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const radius = height / 2;
  const gap = radius * 0.72;
  sphere(ctx, width / 2 - (partner ? gap : 0), radius, radius, me.color);
  if (partner) sphere(ctx, width / 2 + gap, radius, radius, partner.color);
  const done = me.done + (partner ? partner.done : 0);
  const total = me.total + (partner ? partner.total : 0);
  ctx.setTextAlignedCenter();
  label(ctx, share({ done, total }), radius - 24, 36, Font.lightSystemFont(30), Color.white());
  label(ctx, partner ? "вместе" : "сегодня", radius + 11, 16, Font.systemFont(10), Color.white());
  return ctx.getImage();
}

const data = await load();
const widget = new ListWidget();
widget.backgroundColor = new Color("#161618");
widget.setPadding(10, 14, 10, 14);
widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

function line(parent, value, size, opacity) {
  const t = parent.addText(value);
  t.font = Font.systemFont(size);
  t.textColor = new Color("#ffffff", opacity);
  t.lineLimit = 1;
  return t;
}

if (!data) {
  line(widget, "Нет связи с «вдвоём»", 13, 1);
} else {
  const { me, partner } = data;
  const small = config.widgetFamily === "small";
  const width = small ? 128 : 280;
  const height = small ? 74 : 88;
  const picture = widget.addImage(orbits(me, partner, width, height));
  picture.imageSize = new Size(width, height);
  picture.centerAlignImage();
  widget.addSpacer(3);
  if (small) {
    line(widget, `${me.name} · ${share(me)}`, 11, 1).centerAlignText();
    if (partner) line(widget, `${partner.name} · ${share(partner)}`, 11, 1).centerAlignText();
  } else {
    const names = widget.addStack();
    line(names, `${me.name} · ${share(me)}`, 12, 1);
    names.addSpacer();
    if (partner) line(names, `${partner.name} · ${share(partner)}`, 12, 1);
    widget.addSpacer(3);
    line(widget, me.left.length ? `Тебе осталось: ${me.left[0]}` : "У тебя всё готово", 11, 0.7).centerAlignText();
  }
  const stamp = new Date(data.at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  line(widget, "обновлено " + stamp, 8, 0.4).centerAlignText();
}

Script.setWidget(widget);
if (!config.runsInWidget) await widget.presentMedium();
Script.complete();
