import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

let db;

export function openDb(file = config.dbPath) {
	if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
	db = new DatabaseSync(file);
	db.exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA foreign_keys = ON;

		CREATE TABLE IF NOT EXISTS clients (
			serial            TEXT PRIMARY KEY,
			name              TEXT NOT NULL,
			phone             TEXT NOT NULL UNIQUE,
			auth_token        TEXT NOT NULL,
			stamps            INTEGER NOT NULL DEFAULT 0,
			rewards_available INTEGER NOT NULL DEFAULT 0,
			rewards_redeemed  INTEGER NOT NULL DEFAULT 0,
			total_visits      INTEGER NOT NULL DEFAULT 0,
			last_visit_at     TEXT,
			last_reminder_at  TEXT,
			message           TEXT,
			created_at        TEXT NOT NULL,
			updated_at        TEXT NOT NULL
		);

		CREATE TABLE IF NOT EXISTS events (
			id         INTEGER PRIMARY KEY AUTOINCREMENT,
			serial     TEXT NOT NULL REFERENCES clients(serial) ON DELETE CASCADE,
			type       TEXT NOT NULL, -- stamp | undo | redeem | reminder
			created_at TEXT NOT NULL
		);

		-- Inscrições de aviso pelo navegador (cartão web na tela inicial).
		CREATE TABLE IF NOT EXISTS web_push_subscriptions (
			endpoint   TEXT PRIMARY KEY,
			serial     TEXT NOT NULL REFERENCES clients(serial) ON DELETE CASCADE,
			p256dh     TEXT NOT NULL,
			auth       TEXT NOT NULL,
			created_at TEXT NOT NULL
		);

		-- Aparelhos Apple que instalaram o passe (para enviar atualizações).
		CREATE TABLE IF NOT EXISTS apple_registrations (
			device_id  TEXT NOT NULL,
			push_token TEXT NOT NULL,
			serial     TEXT NOT NULL REFERENCES clients(serial) ON DELETE CASCADE,
			created_at TEXT NOT NULL,
			PRIMARY KEY (device_id, serial)
		);
	`);
	return db;
}

const now = () => new Date().toISOString();

export function normalizePhone(phone) {
	return String(phone || "").replace(/\D/g, "");
}

export function createClient({ name, phone }) {
	const serial = crypto.randomUUID();
	const t = now();
	db.prepare(
		`INSERT INTO clients (serial, name, phone, auth_token, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?)`,
	).run(serial, name.trim(), normalizePhone(phone), crypto.randomBytes(24).toString("hex"), t, t);
	return getClient(serial);
}

export function getClient(serial) {
	return db.prepare("SELECT * FROM clients WHERE serial = ?").get(serial);
}

export function getClientByPhone(phone) {
	return db.prepare("SELECT * FROM clients WHERE phone = ?").get(normalizePhone(phone));
}

export function searchClients(q) {
	const digits = normalizePhone(q);
	const like = `%${String(q).trim()}%`;
	return db
		.prepare(
			`SELECT * FROM clients
			 WHERE name LIKE ? ${digits ? "OR phone LIKE ?" : ""}
			 ORDER BY updated_at DESC LIMIT 20`,
		)
		.all(...(digits ? [like, `%${digits}%`] : [like]));
}

function logEvent(serial, type) {
	db.prepare("INSERT INTO events (serial, type, created_at) VALUES (?, ?, ?)").run(serial, type, now());
}

/** Soma um corte. Ao completar o cartão, gera um prêmio e zera os carimbos. */
export function addStamp(serial) {
	const c = getClient(serial);
	if (!c) return null;
	let stamps = c.stamps + 1;
	let rewards = c.rewards_available;
	let earnedReward = false;
	if (stamps >= config.shop.stampsForReward) {
		stamps = 0;
		rewards += 1;
		earnedReward = true;
	}
	const t = now();
	db.prepare(
		`UPDATE clients SET stamps = ?, rewards_available = ?, total_visits = total_visits + 1,
		 last_visit_at = ?, last_reminder_at = NULL, updated_at = ? WHERE serial = ?`,
	).run(stamps, rewards, t, t, serial);
	logEvent(serial, "stamp");
	return { client: getClient(serial), earnedReward };
}

/** Desfaz o último carimbo (caso o barbeiro toque sem querer). */
export function undoStamp(serial) {
	const c = getClient(serial);
	if (!c) return null;
	let { stamps, rewards_available: rewards } = c;
	if (stamps > 0) stamps -= 1;
	else if (rewards > 0) {
		rewards -= 1;
		stamps = config.shop.stampsForReward - 1;
	} else return { client: c, changed: false };
	db.prepare(
		`UPDATE clients SET stamps = ?, rewards_available = ?, total_visits = MAX(total_visits - 1, 0),
		 updated_at = ? WHERE serial = ?`,
	).run(stamps, rewards, now(), serial);
	logEvent(serial, "undo");
	return { client: getClient(serial), changed: true };
}

export function redeemReward(serial) {
	const c = getClient(serial);
	if (!c) return null;
	if (c.rewards_available < 1) return { client: c, redeemed: false };
	db.prepare(
		`UPDATE clients SET rewards_available = rewards_available - 1,
		 rewards_redeemed = rewards_redeemed + 1, updated_at = ? WHERE serial = ?`,
	).run(now(), serial);
	logEvent(serial, "redeem");
	return { client: getClient(serial), redeemed: true };
}

/** Clientes sem corte há `days` dias que ainda não receberam lembrete desde a última visita. */
export function clientsDueForReminder(days) {
	const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
	return db
		.prepare(
			`SELECT * FROM clients
			 WHERE last_visit_at IS NOT NULL AND last_visit_at < ? AND last_reminder_at IS NULL`,
		)
		.all(cutoff);
}

export function setReminder(serial, message) {
	const t = now();
	db.prepare("UPDATE clients SET message = ?, last_reminder_at = ?, updated_at = ? WHERE serial = ?").run(
		message,
		t,
		t,
		serial,
	);
	logEvent(serial, "reminder");
	return getClient(serial);
}

// ---- Registros de aparelhos Apple ----

export function registerAppleDevice(deviceId, pushToken, serial) {
	const existing = db
		.prepare("SELECT 1 FROM apple_registrations WHERE device_id = ? AND serial = ?")
		.get(deviceId, serial);
	db.prepare(
		`INSERT INTO apple_registrations (device_id, push_token, serial, created_at) VALUES (?, ?, ?, ?)
		 ON CONFLICT(device_id, serial) DO UPDATE SET push_token = excluded.push_token`,
	).run(deviceId, pushToken, serial, now());
	return !existing;
}

export function unregisterAppleDevice(deviceId, serial) {
	db.prepare("DELETE FROM apple_registrations WHERE device_id = ? AND serial = ?").run(deviceId, serial);
}

export function appleSerialsForDevice(deviceId, updatedSince) {
	const rows = db
		.prepare(
			`SELECT c.serial, c.updated_at FROM apple_registrations r
			 JOIN clients c ON c.serial = r.serial
			 WHERE r.device_id = ? ${updatedSince ? "AND c.updated_at > ?" : ""}`,
		)
		.all(...(updatedSince ? [deviceId, updatedSince] : [deviceId]));
	return rows;
}

export function applePushTokens(serial) {
	return db
		.prepare("SELECT DISTINCT push_token FROM apple_registrations WHERE serial = ?")
		.all(serial)
		.map((r) => r.push_token);
}

export function removePushToken(token) {
	db.prepare("DELETE FROM apple_registrations WHERE push_token = ?").run(token);
}

// ---- Avisos pelo navegador ----

export function saveWebPush(serial, sub) {
	db.prepare(
		`INSERT INTO web_push_subscriptions (endpoint, serial, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(endpoint) DO UPDATE SET serial = excluded.serial, p256dh = excluded.p256dh, auth = excluded.auth`,
	).run(sub.endpoint, serial, sub.keys.p256dh, sub.keys.auth, now());
}

export function webPushSubscriptions(serial) {
	return db.prepare("SELECT * FROM web_push_subscriptions WHERE serial = ?").all(serial);
}

export function removeWebPush(endpoint) {
	db.prepare("DELETE FROM web_push_subscriptions WHERE endpoint = ?").run(endpoint);
}

export function stats() {
	return db
		.prepare(
			`SELECT COUNT(*) AS clientes,
			        COALESCE(SUM(total_visits), 0) AS cortes,
			        COALESCE(SUM(rewards_redeemed), 0) AS premios_resgatados
			 FROM clients`,
		)
		.get();
}

/** Acesso direto ao banco (scripts e testes). */
export const getDb = () => db;
