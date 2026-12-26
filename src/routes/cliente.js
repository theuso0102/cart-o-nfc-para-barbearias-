import express from "express";
import QRCode from "qrcode";
import { config, appleEnabled, googleEnabled, webPushEnabled } from "../config.js";
import * as db from "../db.js";
import * as apple from "../apple.js";
import * as google from "../google.js";
import { SITE_BG } from "../branding.js";
import { publicClient, publicCompany, imageUrl, sendPage } from "../views.js";
import { staffRoutes } from "./painel.js";

export function validateSignup(body) {
	const name = String(body?.name || "").trim();
	const phone = db.normalizePhone(body?.phone);
	if (name.length < 2 || name.length > 60) return { error: "Informe seu nome." };
	if (phone.length < 10 || phone.length > 13) return { error: "Informe um telefone com DDD." };
	return { name, phone };
}

const svgQr = async (res, value) =>
	res.type("image/svg+xml").send(await QRCode.toString(value, { type: "svg", margin: 1 }));

/** Páginas e dados de uma empresa: /e/:slug (cadastro, painel, etiqueta). */
export function companyRoutes() {
	const r = express.Router();

	r.param("slug", (req, res, next, slug) => {
		req.company = db.getCompanyBySlug(slug);
		if (!req.company) return res.status(404).type("txt").send("Empresa não encontrada.");
		next();
	});

	r.get("/:slug", (req, res) => sendPage(res, "cadastro.html", req.company));
	r.get("/:slug/painel", (req, res) => sendPage(res, "painel.html", req.company));
	r.get("/:slug/etiqueta", (req, res) => sendPage(res, "etiqueta.html", req.company));
	r.get("/:slug/loja", (req, res) => res.json(publicCompany(req.company)));
	r.get("/:slug/qr.svg", (req, res) => svgQr(res, `${config.publicUrl}/e/${req.company.slug}`));

	r.get("/:slug/imagem/:name", (req, res) => {
		const data = db.getImage(req.company.id, req.params.name);
		if (!data) return res.sendStatus(404);
		res.set("Cache-Control", "public, max-age=3600").type("png").send(data);
	});

	r.post("/:slug/cadastro", (req, res) => {
		const v = validateSignup(req.body);
		if (v.error) return res.status(400).json({ error: v.error });
		if (db.getClientByPhone(req.company.id, v.phone)) {
			return res.status(409).json({
				error: "Esse telefone já tem um cartão. Peça no balcão para te enviarem o link de novo.",
			});
		}
		res.status(201).json(publicClient(db.createClient(req.company.id, v), req.company));
	});

	r.use("/:slug/api", staffRoutes());
	return r;
}

/** O cartão de um cliente: /cartao/:serial. */
export function cardRoutes() {
	const r = express.Router();

	r.param("serial", (req, res, next, serial) => {
		req.card = db.getClient(serial);
		if (!req.card) return res.status(404).type("txt").send("Cartão não encontrado. Confira o link ou fale com a empresa.");
		req.company = db.getCompany(req.card.company_id);
		next();
	});

	r.get("/:serial", (req, res) =>
		sendPage(res, "cartao.html", req.company, { MANIFEST: `/cartao/${req.card.serial}/manifest.webmanifest` }),
	);

	r.get("/:serial/dados", (req, res) =>
		res.json({ client: publicClient(req.card, req.company), company: publicCompany(req.company) }),
	);

	// No iPhone, "Adicionar à Tela de Início" abre direto este cartão.
	r.get("/:serial/manifest.webmanifest", (req, res) =>
		res.type("application/manifest+json").json({
			name: `Cartão ${req.company.name}`,
			short_name: req.company.name.slice(0, 12),
			start_url: `/cartao/${req.card.serial}`,
			scope: "/",
			display: "standalone",
			background_color: SITE_BG,
			theme_color: SITE_BG,
			icons: [{ src: imageUrl(req.company, "icone.png"), sizes: "512x512", type: "image/png", purpose: "any" }],
		}),
	);

	r.get("/:serial/qr.svg", (req, res) => svgQr(res, req.card.serial));

	r.post("/:serial/avisos", (req, res) => {
		if (!webPushEnabled()) return res.status(503).json({ error: "Avisos não configurados." });
		const sub = req.body?.subscription;
		if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) {
			return res.status(400).json({ error: "Inscrição inválida." });
		}
		db.saveWebPush(req.card.serial, sub);
		res.status(201).json({ ok: true });
	});

	r.get("/:serial/apple.pkpass", (req, res) => {
		if (!appleEnabled()) return res.status(503).send("Apple Wallet ainda não configurada.");
		const buf = apple.buildPass(req.card, req.company);
		res.set({
			"Content-Type": "application/vnd.apple.pkpass",
			"Content-Disposition": `attachment; filename="fidelidade.pkpass"`,
			"Last-Modified": new Date(req.card.updated_at).toUTCString(),
		});
		res.send(buf);
	});

	r.get("/:serial/google", (req, res) => {
		if (!googleEnabled()) return res.status(503).send("Google Wallet ainda não configurado.");
		res.redirect(google.saveUrl(req.card, req.company));
	});

	return r;
}
