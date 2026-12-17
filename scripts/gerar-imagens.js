// Gera imagens provisórias (um círculo dourado) para o passe.
// Troque depois pelos PNGs com o logo da barbearia, mantendo os mesmos nomes e tamanhos:
//   assets/pass/icon.png 29x29, icon@2x.png 58x58, icon@3x.png 87x87
//   assets/pass/logo.png 160x50, logo@2x.png 320x100, logo@3x.png 480x150
//   public/logo-google.png 660x660 (logo do Google Wallet, precisa ser quadrado)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { ROOT } from "../src/config.js";

const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (buf) => {
	let c = 0xffffffff;
	for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td));
	return Buffer.concat([len, td, crc]);
};

function png(w, h, pixel) {
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) {
		raw[y * (w * 4 + 1)] = 0;
		for (let x = 0; x < w; x++) {
			const [r, g, b, a] = pixel(x, y);
			const i = y * (w * 4 + 1) + 1 + x * 4;
			raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
		}
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8; ihdr[9] = 6; // 8 bits, RGBA
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", ihdr),
		chunk("IDAT", zlib.deflateSync(raw)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

const GOLD = [200, 161, 101];
const DARK = [28, 28, 30];

// Círculo com borda suave; `bg` null = transparente.
const circle = (w, h, cx, cy, r, bg) => (x, y) => {
	const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
	const t = Math.max(0, Math.min(1, r - d + 0.5));
	if (bg) return [...GOLD.map((g, i) => Math.round(g * t + bg[i] * (1 - t))), 255];
	return [...GOLD, Math.round(255 * t)];
};

const out = (rel, buf) => {
	const p = path.join(ROOT, rel);
	fs.mkdirSync(path.dirname(p), { recursive: true });
	if (fs.existsSync(p) && !process.argv.includes("--forcar")) return console.log(`mantido  ${rel}`);
	fs.writeFileSync(p, buf);
	console.log(`criado   ${rel}`);
};

for (const [s, n] of [[1, "icon.png"], [2, "icon@2x.png"], [3, "icon@3x.png"]]) {
	const w = 29 * s;
	out(`assets/pass/${n}`, png(w, w, circle(w, w, w / 2, w / 2, w * 0.38, DARK)));
}
for (const [s, n] of [[1, "logo.png"], [2, "logo@2x.png"], [3, "logo@3x.png"]]) {
	const w = 160 * s, h = 50 * s;
	out(`assets/pass/${n}`, png(w, h, circle(w, h, h / 2, h / 2, h * 0.4, null)));
}
out("public/logo-google.png", png(660, 660, circle(660, 660, 330, 330, 250, DARK)));
