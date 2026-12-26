import express from "express";
import { config, googleEnabled } from "../config.js";
import * as db from "../db.js";
import { SEGMENTS } from "../segments.js";
import { LogoError, buildImages, contrast, readLogo, textOn } from "../branding.js";
import { checkAdminPassword, endSession, guardLogin, hasSession, hashPin, startSession } from "../auth.js";
import { adapters } from "../notify.js";
import { publicCompany } from "../views.js";

const COOKIE = "admin";
const SESSION_HOURS = 12;

class FormError extends Error {}

const text = (v, max) => String(v ?? "").trim().slice(0, max);

function logoBuffer(dataUrl) {
	const m = /^data:image\/[\w.+-]+;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
	if (!m) throw new LogoError("Envie a logo em PNG, JPG, WebP ou SVG.");
	return Buffer.from(m[1], "base64");
}

function coordinate(v, limit) {
	if (v === undefined || v === null || String(v).trim() === "") return null;
	const n = Number(String(v).replace(",", "."));
	if (!Number.isFinite(n) || Math.abs(n) > limit) throw new FormError("Confira a latitude e a longitude.");
	return n;
}

function intBetween(v, min, max, message) {
	const n = Number(v);
	if (!Number.isInteger(n) || n < min || n > max) throw new FormError(message);
	return n;
}

/** Valida o formulário da empresa. Na edição, o PIN em branco mantém o atual. */
function readForm(body = {}, current) {
	const fields = {
		name: text(body.name, 60),
		segment: String(body.segment || ""),
		stamps_for_reward: intBetween(body.stampsForReward, 2, 20, "O cartão pode ter de 2 a 20 carimbos."),
		reward_text: text(body.rewardText, 40),
		card_color: String(body.cardColor || "").toLowerCase(),
		accent_color: String(body.accentColor || "").toLowerCase(),
		address: text(body.address, 120),
		phone: text(body.phone, 30),
		instagram: text(body.instagram, 40),
		latitude: coordinate(body.latitude, 90),
		longitude: coordinate(body.longitude, 180),
		reminder_days: intBetween(body.reminderDays, 0, 365, "O lembrete pode ser de 0 a 365 dias."),
	};
	if (fields.name.length < 2) throw new FormError("Informe o nome da empresa.");
	if (!Object.hasOwn(SEGMENTS, fields.segment)) throw new FormError("Escolha o ramo da empresa.");
	if (!fields.reward_text) throw new FormError("Informe o prêmio.");
	for (const c of [fields.card_color, fields.accent_color]) {
		if (!/^#[0-9a-f]{6}$/.test(c)) throw new FormError("Cor inválida.");
	}
	if (contrast(fields.card_color, fields.accent_color) < 1.5) {
		throw new FormError("A cor de destaque está quase igual à cor do cartão. Escolha outra.");
	}
	if ((fields.latitude === null) !== (fields.longitude === null)) {
		throw new FormError("Preencha a latitude e a longitude, ou deixe as duas em branco.");
	}
	const pin = String(body.pin ?? "").trim();
	if (pin || !current) {
		if (!/^\d{4,8}$/.test(pin)) throw new FormError("O PIN do painel precisa ter de 4 a 8 números.");
		fields.pin_hash = hashPin(pin);
	} else fields.pin_hash = current.pin_hash;
	return fields;
}

const adminCompany = (c) => ({
	...publicCompany(c),
	id: c.id,
	segment: c.segment,
	reminderDays: c.reminder_days,
	latitude: c.latitude,
	longitude: c.longitude,
	stats: db.stats(c.id),
	links: {
		signup: `${config.publicUrl}/e/${c.slug}`,
		panel: `${config.publicUrl}/e/${c.slug}/painel`,
		tag: `${config.publicUrl}/e/${c.slug}/etiqueta`,
	},
});

/** Cria ou atualiza o programa no Google. Uma falha lá não impede de salvar a empresa. */
async function syncGoogle(company) {
	if (!googleEnabled()) return undefined;
	try {
		await adapters.google.ensureClass(company);
	} catch (e) {
		console.error("[google]", e.message);
		return "A empresa foi salva, mas o Google Wallet recusou o cartão. Veja o registro do servidor.";
	}
}

export function adminRoutes() {
	const r = express.Router();

	r.post("/login", express.json({ limit: "10kb" }), (req, res) => {
		if (!config.adminPassword) return res.status(503).json({ error: "Defina ADMIN_PASSWORD no .env." });
		if (!guardLogin(req, res, "admin", () => checkAdminPassword(req.body?.password ?? ""), "Senha incorreta.")) return;
		startSession(res, COOKIE, "admin", config.adminPassword, SESSION_HOURS);
		res.json({ ok: true });
	});

	r.post("/sair", (req, res) => {
		endSession(res, COOKIE);
		res.json({ ok: true });
	});

	r.use((req, res, next) =>
		config.adminPassword && hasSession(req, COOKIE, "admin", config.adminPassword)
			? next()
			: res.status(401).json({ error: "Faça login." }),
	);
	// Só depois do login aceita corpo grande, porque a logo vai dentro do JSON.
	r.use(express.json({ limit: "8mb" }));

	r.get("/empresas", (req, res) =>
		res.json({
			segments: Object.entries(SEGMENTS).map(([id, s]) => ({ id, ...s })),
			companies: db.listCompanies().map(adminCompany),
		}),
	);

	// Lê a logo e sugere as cores, para o admin ver o cartão antes de salvar.
	r.post("/logo", async (req, res) => {
		const { logo, colors } = await readLogo(logoBuffer(req.body?.logo));
		res.json({
			logo: `data:image/png;base64,${logo.toString("base64")}`,
			colors: { ...colors, text: textOn(colors.card) },
		});
	});

	r.post("/empresas", async (req, res) => {
		const fields = readForm(req.body);
		const { logo } = await readLogo(logoBuffer(req.body.logo));
		const company = db.createCompany(fields, await buildImages(logo, fields.card_color));
		const warning = await syncGoogle(company);
		res.status(201).json({ ...adminCompany(company), warning });
	});

	r.param("id", (req, res, next, id) => {
		req.company = db.getCompany(Number(id) || 0);
		if (!req.company) return res.status(404).json({ error: "Empresa não encontrada." });
		next();
	});

	r.put("/empresas/:id", async (req, res) => {
		const fields = readForm(req.body, req.company);
		const newLogo = req.body.logo ? (await readLogo(logoBuffer(req.body.logo))).logo : null;
		const redraw = newLogo || fields.card_color !== req.company.card_color;
		const images = redraw
			? await buildImages(newLogo ?? db.getImage(req.company.id, "logo.png"), fields.card_color)
			: undefined;
		const company = db.updateCompany(req.company.id, fields, images);
		const warning = await syncGoogle(company);
		res.json({ ...adminCompany(company), warning });
	});

	r.delete("/empresas/:id", (req, res) => {
		if (req.body?.confirm !== req.company.name) {
			return res.status(400).json({ error: "O nome digitado não confere." });
		}
		db.deleteCompany(req.company.id);
		res.json({ ok: true });
	});

	r.use((err, req, res, next) => {
		if (err instanceof FormError || err instanceof LogoError) return res.status(400).json({ error: err.message });
		if (err.type === "entity.too.large") return res.status(413).json({ error: "A logo é muito grande. O limite é 5 MB." });
		next(err);
	});

	return r;
}
