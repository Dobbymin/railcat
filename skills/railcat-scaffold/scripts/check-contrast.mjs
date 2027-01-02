import { readFileSync } from "node:fs";

const clamp = (x) => Math.max(0, Math.min(1, x));
const linear = (x) => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
const srgb = (x) => clamp(x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

function number(value) {
  if (value === "none") return 0;
  if (!/^[+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?%?$/i.test(value)) throw Error(value);
  const n = Number(value.replace("%", ""));
  if (!Number.isFinite(n)) throw Error(value);
  return value.endsWith("%") ? n / 100 : n;
}

function color(value, tokens, seen = new Set()) {
  const alias = value.match(/^var\(\s*--([\w-]+)\s*\)$/);
  if (alias) {
    const key = alias[1];
    if (seen.has(key) || !tokens.has(key)) throw Error(value);
    seen.add(key);
    return color(tokens.get(key), tokens, seen);
  }
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) {
    let hex = value.slice(1);
    if (hex.length <= 4) hex = hex.replace(/./g, "$&$&");
    return (hex.length === 6 ? hex + "ff" : hex).match(/../g).map((s) => parseInt(s, 16) / 255);
  }
  const match = value.match(/^oklch\(([^/]+)(?:\/([^/]+))?\)$/i);
  if (!match) throw Error(value);
  const parts = match[1].trim().split(/\s+/);
  if (parts.length !== 3) throw Error(value);
  const L = clamp(number(parts[0]));
  const C = Math.max(0, number(parts[1]) * (parts[1].endsWith("%") ? 0.4 : 1));
  const h = number(parts[2].replace(/deg$/i, "")) * Math.PI / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(srgb);
  if (!rgb.every(Number.isFinite)) throw Error(value);
  return [...rgb, clamp(number(match[2]?.trim() ?? "1"))];
}

function over([r, g, b, alpha], below) {
  return [r, g, b].map((x, i) => x * alpha + below[i] * (1 - alpha));
}

function luminance(rgb) {
  const [r, g, b] = rgb.map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const pairs = [
  ["foreground", "background"],
  ...["card", "popover", "primary", "secondary", "muted", "accent", "destructive", "sidebar", "sidebar-primary", "sidebar-accent"]
    .map((name) => [name + "-foreground", name]),
  ["muted-foreground", "background"], ["muted-foreground", "card"],
  ["destructive", "background"], ["destructive", "card"], ["primary", "background"],
  ["destructive", "background", "tint"], ["destructive", "card", "tint"],
];

const css = readFileSync(process.argv[2], "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const root = new Map();
const dark = new Map();
for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  for (const selector of selectors.slice(selectors.lastIndexOf(";") + 1).split(",")) {
    const theme = selector.trim();
    if (theme !== ":root" && theme !== ".dark") continue;
    const tokens = theme === ":root" ? root : dark;
    for (const [, key, value] of body.matchAll(/--([\w-]+)\s*:\s*([^;]*)/g)) {
      tokens.set(key, value.trim());
    }
  }
}

let count = 0;
for (const [theme, tokens] of [["light", root], ["dark", new Map([...root, ...dark])]]) {
  if (theme === "dark" && !dark.size) continue;
  const read = (name) => color(tokens.get(name), tokens);
  for (const [fg, bg, tint] of pairs) {
    if (!tokens.has(fg) || !tokens.has(bg)) continue;
    count++;
    const opacity = theme === "dark" ? 0.2 : 0.1;
    const label = `${theme} ${fg}/${tint ? `bg-destructive/${opacity * 100} on ${bg}` : bg}`;
    try {
      const canvas = [1, 1, 1];
      const base = tokens.has("background") ? over(read("background"), canvas) : canvas;
      let surface = bg === "background" ? base : over(read(bg), base);
      const text = read(fg);
      if (tint) surface = over([...text.slice(0, 3), opacity], surface);
      const a = luminance(over(text, surface));
      const b = luminance(surface);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const pass = ratio >= 4.5;
      if (!pass) process.exitCode = 1;
      console.log(label, (Math.floor(ratio * 100) / 100).toFixed(2), pass ? "pass" : "fail");
    } catch (error) {
      console.log(label, "fail", "색상 해석 실패", error.message);
      process.exitCode = 1;
    }
  }
}
if (!count) {
  console.error("검사할 색상 쌍이 없습니다.");
  process.exitCode = 2;
}
