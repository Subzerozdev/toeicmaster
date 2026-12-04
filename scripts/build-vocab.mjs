// Chuyển data/vocab.txt -> public/vocab.json
import { readFileSync, writeFileSync } from "node:fs";

const lines = readFileSync(new URL("../data/vocab.txt", import.meta.url), "utf8").split(/\r?\n/);
const cards = [];
const warn = [];
const norm = (s) => s.toLowerCase().replace(/[^a-z]/g, "");

lines.forEach((raw, i) => {
  const line = raw.trim();
  if (!line || line.startsWith("#")) return;
  const parts = line.split("|").map((s) => s.trim());
  const where = `dòng ${i + 1}`;
  if (line.startsWith("+")) {
    const last = cards[cards.length - 1];
    if (!last || parts.length < 2) return warn.push(`${where}: cụm từ sai định dạng`);
    last.p.push([parts[0].slice(1).trim(), parts[1]]);
    return;
  }
  const [word, pos, vi, exEn, exVi] = parts;
  if (!word || !pos || !vi) return warn.push(`${where}: thiếu trường`);
  let card = cards[cards.length - 1];
  if (!card || card.w.toLowerCase() !== word.toLowerCase()) {
    card = { id: cards.length + 1, w: word, m: [], e: null, p: [] };
    cards.push(card);
  }
  card.m.push([pos, vi]);
  if (exEn && !card.e) {
    const mk = exEn.match(/\[\[(.+?)\]\]/);
    if (!mk) warn.push(`${where}: ví dụ thiếu [[ ]]`);
    else if (norm(mk[1]) !== norm(word)) warn.push(`${where}: [[${mk[1]}]] khác từ "${word}"`);
    card.e = [exEn, exVi || ""];
  }
});

writeFileSync(new URL("../public/vocab.json", import.meta.url), JSON.stringify({ cards }));
const withEx = cards.filter((c) => c.e).length;
console.log(`Đã tạo ${cards.length} thẻ (${withEx} có ví dụ, ${cards.reduce((a, c) => a + c.p.length, 0)} cụm từ).`);
warn.forEach((w) => console.log("CẢNH BÁO:", w));
