export const $ = (id) => document.getElementById(id);
export function el(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
export function age(timestamp) {
  if (timestamp == null) return "age unknown";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  for (const [unit, size] of [
    ["year", 31536000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ]) {
    const n = Math.floor(seconds / size);
    if (n) return n + " " + unit + (n === 1 ? "" : "s");
  }
  return seconds + " second" + (seconds === 1 ? "" : "s");
}
