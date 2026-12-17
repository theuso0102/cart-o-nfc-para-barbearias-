import path from "node:path";
import crypto from "node:crypto";
import express from "express";
import QRCode from "qrcode";
import fs from "node:fs";
import { config, ROOT, appleEnabled, googleEnabled, webPushEnabled, siteLogoUrl } from "./config.js";
import * as db from "./db.js";
import * as apple from "./apple.js";
import * as google from "./google.js";
import { syncClient } from "./notify.js";
import { scheduleReminders } from "./reminders.js";

const PUBLIC = path.join(ROOT, "public");

export function createApp() {
	const app = express();
	app.set("trust proxy", true);
	app.use(express.json({ limit: "100kb" }));
	app.use("/static", express.static(PUBLIC, { maxAge: "1h" }));
	app.get("/vendor/html5-qrcode.min.js", (req, res) =>
		res.sendFile(path.join(ROOT, "node_modules", "html5-qrcode", "html5-qrcode.min.js")),
	);

	const esc = (v) =>
		String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
	const iconUrl = () =>
		fs.existsSync(path.join(PUBLIC, "brand", "icon.png")) ? "/static/brand/icon.png" : "/static/logo-google.png";
	// Páginas com {{VARIAVEIS}} trocadas no servidor (nome, cores, manifest).
	const page = (file, extra = () => ({})) => (req, res) => {
		const vars = {
			SHOP: config.shop.name,
			ACCENT: config.shop.accentColor,
			BG: config.shop.siteBackground,
			ICON: iconUrl(),
			MANIFEST: "",
			...extra(req),
		};
		const html = fs.readFileSync(path.join(PUBLIC, file), "utf8").replace(/\{\{(\w+)\}\}/g, (_, k) => esc(vars[k]));
		res.type("html").send(html);
	};
	const publicClient = (c) => ({
		serial: c.serial,
		name: c.name,
		phone: c.phone,
		stamps: c.stamps,
		stampsForReward: config.shop.stampsForReward,
		rewardsAvailable: c.rewards_available,
		rewardsRedeemed: c.rewards_redeemed,
		totalVisits: c.total_visits,
		lastVisitAt: c.last_visit_at,
		cardUrl: `${config.publicUrl}/cartao/${c.serial}`,
	});

	// ---------------- Cliente ----------------

	app.get("/", page("cadastro.html"));
	app.get("/cartao/:serial", page("cartao.html", (req) => ({ MANIFEST: `/cartao/${req.params.serial}/manifest.webmanifest` })));

	// Manifest do cartão: no iPhone, "Adicionar à Tela de Início" abre direto este cartão.
	app.get("/cartao/:serial/manifest.webmanifest", (req, res) => {
		if (!db.getClient(req.params.serial)) return res.sendStatus(404);
		res.type("application/manifest+json").json({
			name: `Cartão ${config.shop.name}`,
			short_name: config.shop.name.slice(0, 12),
			start_url: `/cartao/${req.params.serial}`,
			scope: "/",
			display: "standalone",
			background_color: config.shop.siteBackground,
			theme_color: config.shop.siteBackground,
			icons: [{ src: iconUrl(), sizes: "660x660", type: "image/png", purpose: "any" }],
		});
	});

	// Service worker na raiz para receber os avisos.
	app.get("/sw.js", (req, res) => {
		res.set({ "Content-Type": "text/javascript", "Cache-Control": "no-cache" });
		res.sendFile(path.join(PUBLIC, "sw.js"));
	});

	app.post("/api/cartao/:serial/avisos", (req, res) => {
		if (!webPushEnabled()) return res.status(503).json({ error: "Avisos não configurados." });
		const c = db.getClient(req.params.serial);
		if (!c) return res.status(404).json({ error: "Cartão não encontrado." });
		const sub = req.body?.subscription;
		if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) {
			return res.status(400).json({ error: "Inscrição inválida." });
		}
		db.saveWebPush(c.serial, sub);
		res.status(201).json({ ok: true });
	});

	app.get("/api/loja", (req, res) =>
		res.json({
			name: config.shop.name,
			slogan: config.shop.slogan,
			stampsForReward: config.shop.stampsForReward,
			rewardText: config.shop.rewardText,
			address: config.shop.address,
			phone: config.shop.phone,
			instagram: config.shop.instagram,
			logoUrl: siteLogoUrl(),
			colors: {
				accent: config.shop.accentColor,
				siteBackground: config.shop.siteBackground,
				card: config.shop.backgroundColor,
				cardText: config.shop.foregroundColor,
			},
			apple: appleEnabled(),
			google: googleEnabled(),
			webPushKey: webPushEnabled() ? config.webPush.publicKey : null,
		}),
	);

	function validateSignup(body) {
		const name = String(body?.name || "").trim();
		const phone = db.normalizePhone(body?.phone);
		if (name.length < 2 || name.length > 60) return { error: "Informe seu nome." };
		if (phone.length < 10 || phone.length > 13) return { error: "Informe um telefone com DDD." };
		return { name, phone };
	}

	app.post("/api/cadastro", (req, res) => {
		const v = validateSignup(req.body);
		if (v.error) return res.status(400).json({ error: v.error });
		if (db.getClientByPhone(v.phone)) {
			return res.status(409).json({
				error: "Esse telefone já tem um cartão. Peça ao barbeiro para te enviar o link de novo.",
			});
		}
		res.status(201).json(publicClient(db.createClient(v)));
	});

	app.get("/api/cartao/:serial", (req, res) => {
		const c = db.getClient(req.params.serial);
		if (!c) return res.status(404).json({ error: "Cartão não encontrado." });
		res.json(publicClient(c));
	});

	app.get("/cartao/:serial/apple.pkpass", (req, res) => {
		if (!appleEnabled()) return res.status(503).send("Apple Wallet ainda não configurada.");
		const c = db.getClient(req.params.serial);
		if (!c) return res.status(404).send("Cartão não encontrado.");
		try {
			const buf = apple.buildPass(c);
			res.set({
				"Content-Type": "application/vnd.apple.pkpass",
				"Content-Disposition": `attachment; filename="fidelidade.pkpass"`,
				"Last-Modified": new Date(c.updated_at).toUTCString(),
			});
			res.send(buf);
		} catch (e) {
			console.error("[apple] erro ao gerar passe:", e);
			res.status(500).send("Erro ao gerar o cartão.");
		}
	});

	// QR code do cartão (para quem não usa carteira digital ou para mostrar na tela).
	app.get("/cartao/:serial/qr.svg", async (req, res) => {
		const c = db.getClient(req.params.serial);
		if (!c) return res.sendStatus(404);
		res.type("image/svg+xml").send(await QRCode.toString(c.serial, { type: "svg", margin: 1 }));
	});

	app.get("/cartao/:serial/google", (req, res) => {
		if (!googleEnabled()) return res.status(503).send("Google Wallet ainda não configurado.");
		const c = db.getClient(req.params.serial);
		if (!c) return res.status(404).send("Cartão não encontrado.");
		res.redirect(google.saveUrl(c));
	});

	// ---------------- Web service da Apple Wallet ----------------
	// https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes

	const aw = express.Router();
	const passTypeOk = (req) => req.params.passTypeId === config.apple.passTypeIdentifier;
	const appleAuth = (req) => {
		const c = db.getClient(req.params.serial);
		const header = req.get("Authorization") || "";
		if (!c || !passTypeOk(req)) return null;
		const expected = Buffer.from(`ApplePass ${c.auth_token}`);
		const got = Buffer.from(header);
		return got.length === expected.length && crypto.timingSafeEqual(got, expected) ? c : null;
	};

	aw.post("/v1/devices/:deviceId/registrations/:passTypeId/:serial", (req, res) => {
		const c = appleAuth(req);
		if (!c) return res.sendStatus(401);
		const pushToken = req.body?.pushToken;
		if (!pushToken) return res.sendStatus(400);
		const created = db.registerAppleDevice(req.params.deviceId, pushToken, c.serial);
		res.sendStatus(created ? 201 : 200);
	});

	aw.delete("/v1/devices/:deviceId/registrations/:passTypeId/:serial", (req, res) => {
		const c = appleAuth(req);
		if (!c) return res.sendStatus(401);
		db.unregisterAppleDevice(req.params.deviceId, c.serial);
		res.sendStatus(200);
	});

	aw.get("/v1/devices/:deviceId/registrations/:passTypeId", (req, res) => {
		if (!passTypeOk(req)) return res.sendStatus(404);
		const rows = db.appleSerialsForDevice(req.params.deviceId, req.query.passesUpdatedSince);
		if (!rows.length) return res.sendStatus(204);
		const lastUpdated = rows.map((r) => r.updated_at).sort().at(-1);
		res.json({ serialNumbers: rows.map((r) => r.serial), lastUpdated });
	});

	aw.get("/v1/passes/:passTypeId/:serial", (req, res) => {
		const c = appleAuth(req);
		if (!c) return res.sendStatus(401);
		const since = req.get("If-Modified-Since");
		if (since && Math.floor(new Date(c.updated_at).getTime() / 1000) <= new Date(since).getTime() / 1000) {
			return res.sendStatus(304);
		}
		res.set({
			"Content-Type": "application/vnd.apple.pkpass",
			"Last-Modified": new Date(c.updated_at).toUTCString(),
		});
		res.send(apple.buildPass(c));
	});

	aw.post("/v1/log", (req, res) => {
		for (const l of req.body?.logs || []) console.log("[apple log]", l);
		res.sendStatus(200);
	});
	app.use("/apple", aw);

	// ---------------- Painel do barbeiro ----------------

	const SESSION_HOURS = 24 * 30;
	const secret = config.staff.sessionSecret || crypto.randomBytes(32).toString("hex");
	const sign = (v) => crypto.createHmac("sha256", secret).update(v).digest("base64url");
	const makeSession = () => {
		const exp = String(Date.now() + SESSION_HOURS * 3600_000);
		return `${exp}.${sign(exp)}`;
	};
	const validSession = (raw) => {
		const [exp, sig] = String(raw || "").split(".");
		if (!exp || !sig || Number(exp) < Date.now()) return false;
		const a = Buffer.from(sig);
		const b = Buffer.from(sign(exp));
		return a.length === b.length && crypto.timingSafeEqual(a, b);
	};
	const getCookie = (req, name) =>
		(req.get("Cookie") || "")
			.split(";")
			.map((s) => s.trim().split("="))
			.find(([k]) => k === name)?.[1];

	const attempts = new Map(); // ip -> { n, until }
	app.post("/api/painel/login", (req, res) => {
		if (!config.staff.pin) return res.status(503).json({ error: "Defina STAFF_PIN no .env." });
		const a = attempts.get(req.ip) || { n: 0, until: 0 };
		if (a.until > Date.now()) return res.status(429).json({ error: "Muitas tentativas. Espere alguns minutos." });
		const pin = Buffer.from(String(req.body?.pin || ""));
		const ok = Buffer.from(config.staff.pin);
		if (pin.length !== ok.length || !crypto.timingSafeEqual(pin, ok)) {
			a.n += 1;
			if (a.n >= 5) Object.assign(a, { n: 0, until: Date.now() + 5 * 60_000 });
			attempts.set(req.ip, a);
			return res.status(401).json({ error: "PIN incorreto." });
		}
		attempts.delete(req.ip);
		const secure = config.publicUrl.startsWith("https") ? "; Secure" : "";
		res.set(
			"Set-Cookie",
			`painel=${makeSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}${secure}`,
		);
		res.json({ ok: true });
	});

	app.get("/painel", page("painel.html"));

	const staff = express.Router();
	staff.use((req, res, next) => (validSession(getCookie(req, "painel")) ? next() : res.status(401).json({ error: "Faça login." })));

	staff.get("/resumo", (req, res) =>
		res.json({ ...db.stats(), apple: appleEnabled(), google: googleEnabled(), webPush: webPushEnabled() }),
	);

	staff.get("/clientes", (req, res) => {
		const q = String(req.query.q || "").trim();
		if (q.length < 2) return res.json([]);
		res.json(db.searchClients(q).map(publicClient));
	});

	staff.post("/clientes", (req, res) => {
		const v = validateSignup(req.body);
		if (v.error) return res.status(400).json({ error: v.error });
		const existing = db.getClientByPhone(v.phone);
		if (existing) return res.status(200).json({ ...publicClient(existing), existing: true });
		res.status(201).json(publicClient(db.createClient(v)));
	});

	const withClient = (fn) => async (req, res) => {
		if (!db.getClient(req.params.serial)) return res.status(404).json({ error: "Cartão não encontrado." });
		await fn(req, res);
	};

	staff.get("/clientes/:serial", withClient((req, res) => res.json(publicClient(db.getClient(req.params.serial)))));

	staff.post(
		"/clientes/:serial/carimbo",
		withClient(async (req, res) => {
			const { client, earnedReward } = db.addStamp(req.params.serial);
			const body = earnedReward
				? `Parabéns, você completou o cartão! ${config.shop.rewardText} liberado.`
				: `Corte registrado! Agora você tem ${apple.stampsLabel(client)}.`;
			const sync = await syncClient(client, { header: config.shop.name, body });
			res.json({ ...publicClient(client), earnedReward, sync });
		}),
	);

	staff.post(
		"/clientes/:serial/desfazer",
		withClient(async (req, res) => {
			const { client, changed } = db.undoStamp(req.params.serial);
			const sync = changed ? await syncClient(client) : {};
			res.json({ ...publicClient(client), changed, sync });
		}),
	);

	staff.post(
		"/clientes/:serial/resgatar",
		withClient(async (req, res) => {
			const { client, redeemed } = db.redeemReward(req.params.serial);
			if (!redeemed) return res.status(400).json({ error: "Esse cliente não tem prêmio disponível." });
			const sync = await syncClient(client);
			res.json({ ...publicClient(client), sync });
		}),
	);

	app.use("/api/painel", staff);

	app.use((err, req, res, next) => {
		console.error(err);
		res.status(500).json({ error: "Erro interno." });
	});

	return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	db.openDb();
	if (!config.staff.pin) console.warn("⚠  STAFF_PIN não definido: o painel do barbeiro fica bloqueado.");
	if (!config.staff.sessionSecret) console.warn("⚠  SESSION_SECRET não definido: os logins do painel caem a cada reinício.");
	console.log(`Apple Wallet: ${appleEnabled() ? "configurada" : "NÃO configurada"}`);
	console.log(`Google Wallet: ${googleEnabled() ? "configurado" : "NÃO configurado"}`);
	console.log(`Avisos pelo navegador: ${webPushEnabled() ? "configurados" : "NÃO configurados"}`);
	scheduleReminders();
	createApp().listen(config.port, () => console.log(`Rodando em ${config.publicUrl} (porta ${config.port})`));
}
