import sharp from "sharp";

/** Fundo escuro de todas as páginas do site. */
export const SITE_BG = "#0f0f11";
const DARK_CARD = "#111113";
const MAX_PIXELS = 40_000_000;
const FORMATS = new Set(["png", "jpeg", "webp", "svg"]);

export class LogoError extends Error {}

// ---------- Cores ----------

const toHex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function luminance(hex) {
	const [r, g, b] = toRgb(hex).map((v) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contraste entre duas cores, de 1 a 21 (fórmula da WCAG). */
export function contrast(a, b) {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

/** Preto ou branco, o que ficar mais legível sobre a cor. */
export const textOn = (bg) => (contrast(bg, "#ffffff") >= contrast(bg, "#111111") ? "#ffffff" : "#111111");

function toHsl(hex) {
	const [r, g, b] = toRgb(hex).map((v) => v / 255);
	const max = Math.max(r, g, b);
	const d = max - Math.min(r, g, b);
	const l = max - d / 2;
	if (!d) return [0, 0, l];
	const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}

function fromHsl(h, s, l) {
	const channel = (n) => {
		const k = (n + h / 30) % 12;
		return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
	};
	return toHex([channel(0), channel(8), channel(4)]);
}

/** Clareia ou escurece a cor, sem mudar o tom, até ficar legível sobre o fundo. */
export function readable(color, bg, min = 4.5) {
	if (contrast(color, bg) >= min) return color;
	const [h, s, l] = toHsl(color);
	const end = textOn(bg) === "#ffffff" ? 1 : 0;
	for (let t = 0.05; t < 1; t += 0.05) {
		const c = fromHsl(h, s, l + (end - l) * t);
		if (contrast(c, bg) >= min) return c;
	}
	return textOn(bg);
}

/** Quanto a cor é viva: 0 para cinza, 1 para uma cor pura. */
const vividness = (p) => (Math.max(...p) - Math.min(...p)) / 255;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mean = (list) => [0, 1, 2].map((i) => list.reduce((s, p) => s + p[i], 0) / list.length);

/** Descobre as cores do cartão a partir da logo. */
async function pickColors(png) {
	const { data, info } = await sharp(png)
		.resize(80, 80, { fit: "inside" })
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });

	const solid = [];
	const border = [];
	for (let y = 0; y < info.height; y++) {
		for (let x = 0; x < info.width; x++) {
			const i = (y * info.width + x) * 4;
			if (data[i + 3] < 128) continue;
			const p = [data[i], data[i + 1], data[i + 2]];
			solid.push(p);
			if (x === 0 || y === 0 || x === info.width - 1 || y === info.height - 1) border.push(p);
		}
	}
	if (!solid.length) throw new LogoError("A imagem da logo está vazia.");

	let card;
	let ink = solid;
	const edge = 2 * (info.width + info.height) - 4;
	const borderColor = border.length ? mean(border) : null;
	if (border.length > edge * 0.95 && border.every((p) => distance(p, borderColor) < 40)) {
		// Logo com fundo liso: o cartão usa a mesma cor e a logo se mistura a ele.
		card = toHex(borderColor);
		ink = solid.filter((p) => distance(p, borderColor) > 60);
	} else {
		// Fundo transparente (ou foto): escuro para logo clara, branco para logo escura.
		card = luminance(toHex(mean(solid))) > 0.18 ? DARK_CARD : "#ffffff";
	}

	// Destaque: a cor viva que mais aparece no desenho.
	const buckets = new Map();
	for (const p of ink) {
		const v = vividness(p);
		if (v < 0.12) continue;
		const key = p.map((v) => v >> 5).join();
		const b = buckets.get(key) ?? { score: 0, list: [] };
		b.score += v ** 2;
		b.list.push(p);
		buckets.set(key, b);
	}
	const best = [...buckets.values()].sort((a, b) => b.score - a.score)[0];
	const accent = best && best.list.length > ink.length * 0.01 ? toHex(mean(best.list)) : textOn(card);
	return { card, accent: readable(accent, card) };
}

// ---------- Imagens ----------

/** Confere o arquivo enviado e devolve a logo limpa, sem bordas sobrando, com as cores sugeridas. */
export async function readLogo(buffer) {
	let png;
	try {
		const { format } = await sharp(buffer, { limitInputPixels: MAX_PIXELS }).metadata();
		if (!FORMATS.has(format)) throw new Error(format);
		png = await sharp(buffer, { limitInputPixels: MAX_PIXELS })
			.rotate()
			.resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
			.png()
			.toBuffer();
	} catch {
		throw new LogoError("Não consegui ler a logo. Envie um arquivo PNG, JPG, WebP ou SVG.");
	}
	const logo = await sharp(png).trim({ threshold: 12 }).png().toBuffer().catch(() => png);
	return { logo, colors: await pickColors(png) };
}

/** Gera todos os tamanhos que o site, o Google Wallet e a Apple Wallet pedem. */
export async function buildImages(logo, card) {
	const square = async (size, fill) => {
		const inner = Math.round(size * fill);
		const art = await sharp(logo).resize(inner, inner, { fit: "inside" }).png().toBuffer();
		return sharp({ create: { width: size, height: size, channels: 3, background: card } })
			.composite([{ input: art, gravity: "center" }])
			.png()
			.toBuffer();
	};
	const wide = (s) =>
		sharp(logo).resize(160 * s, 50 * s, { fit: "inside" }).png().toBuffer();

	const jobs = {
		"logo.png": logo,
		"icone.png": square(512, 0.8),
		// O Google recorta a logo em círculo, por isso a margem maior.
		"google.png": square(660, 0.66),
		"passe-icon.png": square(29, 0.9),
		"passe-icon@2x.png": square(58, 0.9),
		"passe-icon@3x.png": square(87, 0.9),
		"passe-logo.png": wide(1),
		"passe-logo@2x.png": wide(2),
		"passe-logo@3x.png": wide(3),
	};
	return Object.fromEntries(await Promise.all(Object.entries(jobs).map(async ([k, v]) => [k, await v])));
}
