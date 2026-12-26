import express from "express";
import { appleEnabled, googleEnabled, webPushEnabled } from "../config.js";
import * as db from "../db.js";
import * as apple from "../apple.js";
import { checkPin, guardLogin, hasSession, startSession } from "../auth.js";
import { syncClient } from "../notify.js";
import { termsFor } from "../segments.js";
import { publicClient } from "../views.js";
import { validateSignup } from "./cliente.js";

const SESSION_HOURS = 24 * 30;

/** Painel de quem atende. `req.company` já vem preenchida e só os clientes dela aparecem. */
export function staffRoutes() {
	const r = express.Router({ mergeParams: true });
	const cookie = (c) => `painel_${c.id}`;
	const subject = (c) => `painel:${c.id}`;
	const view = (client, company) => ({ ...publicClient(client, company), phone: client.phone });

	r.post("/login", (req, res) => {
		const c = req.company;
		if (!guardLogin(req, res, subject(c), () => checkPin(req.body?.pin ?? "", c.pin_hash), "PIN incorreto.")) return;
		startSession(res, cookie(c), subject(c), c.pin_hash, SESSION_HOURS);
		res.json({ ok: true });
	});

	r.use((req, res, next) =>
		hasSession(req, cookie(req.company), subject(req.company), req.company.pin_hash)
			? next()
			: res.status(401).json({ error: "Faça login." }),
	);

	r.get("/resumo", (req, res) =>
		res.json({
			...db.stats(req.company.id),
			apple: appleEnabled(),
			google: googleEnabled(),
			webPush: webPushEnabled(),
		}),
	);

	r.get("/clientes", (req, res) => {
		const q = String(req.query.q || "").trim();
		if (q.length < 2) return res.json([]);
		res.json(db.searchClients(req.company.id, q).map((c) => view(c, req.company)));
	});

	r.post("/clientes", (req, res) => {
		const v = validateSignup(req.body);
		if (v.error) return res.status(400).json({ error: v.error });
		const existing = db.getClientByPhone(req.company.id, v.phone);
		if (existing) return res.status(200).json({ ...view(existing, req.company), existing: true });
		res.status(201).json(view(db.createClient(req.company.id, v), req.company));
	});

	r.param("serial", (req, res, next, serial) => {
		req.card = db.getClient(serial);
		if (req.card?.company_id !== req.company.id) {
			return res.status(404).json({ error: "Esse cartão não é desta empresa." });
		}
		next();
	});

	r.get("/clientes/:serial", (req, res) => res.json(view(req.card, req.company)));

	r.post("/clientes/:serial/carimbo", async (req, res) => {
		const { company } = req;
		const { client, earnedReward } = db.addStamp(req.params.serial);
		const body = earnedReward
			? `Parabéns, você completou o cartão! ${company.reward_text} liberado.`
			: `${termsFor(company).done} Agora você tem ${apple.stampsLabel(client, company)}.`;
		const sync = await syncClient(client, company, { header: company.name, body });
		res.json({ ...view(client, company), earnedReward, sync });
	});

	r.post("/clientes/:serial/desfazer", async (req, res) => {
		const { client, changed } = db.undoStamp(req.params.serial);
		const sync = changed ? await syncClient(client, req.company) : {};
		res.json({ ...view(client, req.company), changed, sync });
	});

	r.post("/clientes/:serial/resgatar", async (req, res) => {
		const { client, redeemed } = db.redeemReward(req.params.serial);
		if (!redeemed) return res.status(400).json({ error: "Esse cliente não tem prêmio disponível." });
		const sync = await syncClient(client, req.company);
		res.json({ ...view(client, req.company), sync });
	});

	return r;
}
