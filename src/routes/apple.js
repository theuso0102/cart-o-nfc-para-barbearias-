import crypto from "node:crypto";
import express from "express";
import { config } from "../config.js";
import * as db from "../db.js";
import * as apple from "../apple.js";

/**
 * Web service que a Apple Wallet chama para atualizar os passes.
 * https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes
 */
export function appleRoutes() {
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
		res.send(apple.buildPass(c, db.getCompany(c.company_id)));
	});

	aw.post("/v1/log", (req, res) => {
		for (const l of req.body?.logs || []) console.log("[apple log]", l);
		res.sendStatus(200);
	});
	return aw;
}
