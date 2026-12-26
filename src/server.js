import path from "node:path";
import express from "express";
import { config, ROOT, appleEnabled, googleEnabled, webPushEnabled } from "./config.js";
import * as db from "./db.js";
import { scheduleReminders } from "./reminders.js";
import { sendPage } from "./views.js";
import { adminRoutes } from "./routes/admin.js";
import { appleRoutes } from "./routes/apple.js";
import { cardRoutes, companyRoutes } from "./routes/cliente.js";

const PUBLIC = path.join(ROOT, "public");

export function createApp() {
	const app = express();
	app.disable("x-powered-by");
	app.set("trust proxy", config.trustProxy);
	app.use((req, res, next) => {
		res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "same-origin" });
		next();
	});

	app.use("/static", express.static(path.join(PUBLIC, "static"), { maxAge: "1h" }));
	app.get("/vendor/html5-qrcode.min.js", (req, res) =>
		res.sendFile(path.join(ROOT, "node_modules", "html5-qrcode", "html5-qrcode.min.js")),
	);
	// Service worker na raiz para receber os avisos.
	app.get("/sw.js", (req, res) => {
		res.set({ "Content-Type": "text/javascript", "Cache-Control": "no-cache" });
		res.sendFile(path.join(PUBLIC, "sw.js"));
	});

	app.get("/", (req, res) => sendPage(res, "inicio.html"));
	app.get("/admin", (req, res) => sendPage(res, "admin.html"));
	app.use("/api/admin", adminRoutes()); // lê o próprio JSON, com limite maior por causa da logo

	app.use(express.json({ limit: "100kb" }));
	app.use("/e", companyRoutes());
	app.use("/cartao", cardRoutes());
	app.use("/apple", appleRoutes());

	app.use((err, req, res, next) => {
		if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: "Pedido inválido." });
		console.error(err);
		res.status(500).json({ error: "Erro interno." });
	});

	return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	db.openDb();
	if (!config.adminPassword) console.warn("⚠  ADMIN_PASSWORD não definida: o acesso admin fica bloqueado.");
	if (!config.sessionSecret) console.warn("⚠  SESSION_SECRET não definido: os logins caem a cada reinício.");
	console.log(`Apple Wallet: ${appleEnabled() ? "configurada" : "NÃO configurada"}`);
	console.log(`Google Wallet: ${googleEnabled() ? "configurado" : "NÃO configurado"}`);
	console.log(`Avisos pelo navegador: ${webPushEnabled() ? "configurados" : "NÃO configurados"}`);
	scheduleReminders();
	createApp().listen(config.port, () => console.log(`Rodando em ${config.publicUrl} (admin em ${config.publicUrl}/admin)`));
}
