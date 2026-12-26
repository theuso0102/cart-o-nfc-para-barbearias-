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

		CREATE TABLE IF NOT EXISTS companies (
			id                INTEGER PRIMARY KEY AUTOINCREMENT,
			slug              TEXT NOT NULL UNIQUE,
			name              TEXT NOT NULL,
			segment           TEXT NOT NULL,
			stamps_for_reward INTEGER NOT NULL,
			reward_text       TEXT NOT NULL,
			card_color        TEXT NOT NULL,
			accent_color      TEXT NOT NULL,
			address           TEXT NOT NULL DEFAULT '',
			phone             TEXT NOT NULL DEFAULT '',
			instagram         TEXT NOT NULL DEFAULT '',
			latitude          REAL,
			longitude         REAL,
			reminder_days     INTEGER NOT NULL DEFAULT 21,
			pin_hash          TEXT NOT NULL,
			created_at        TEXT NOT NULL,
			updated_at        TEXT NOT NULL
		);

		-- Logo da empresa já nos tamanhos do site e das carteiras.
		CREATE TABLE IF NOT EXISTS company_images (
			company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
			name       TEXT NOT NULL,
			data       BLOB NOT NULL,
			PRIMARY KEY (company_id, name)
		);

		CREATE TABLE IF NOT EXISTS clients (
			serial            TEXT PRIMARY KEY,
			company_id        INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
			name              TEXT NOT NULL,
			phone             TEXT NOT NULL,
			auth_token        TEXT NOT NULL,
			stamps            INTEGER NOT NULL DEFAULT 0,
			rewards_available INTEGER NOT NULL DEFAULT 0,
			rewards_redeemed  INTEGER NOT NULL DEFAULT 0,
			total_visits      INTEGER NOT NULL DEFAULT 0,
			last_visit_at     TEXT,
			last_reminder_at  TEXT,
			message           TEXT,
			created_at        TEXT NOT NULL,
			updated_at        TEXT NOT NULL,
			UNIQUE (company_id, phone)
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

// ---- Empresas ----

const COMPANY_FIELDS = [
	"name", "segment", "stamps_for_reward", "reward_text", "card_color", "accent_color",
	"address", "phone", "instagram", "latitude", "longitude", "reminder_days", "pin_hash",
];

function transaction(fn) {
	db.exec("BEGIN");
	try {
		const result = fn();
		db.exec("COMMIT");
		return result;
	} catch (e) {
		db.exec("ROLLBACK");
		throw e;
	}
}

function freeSlug(name) {
	const base =
		name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
			.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "empresa";
	let slug = base;
	for (let i = 2; getCompanyBySlug(slug); i++) slug = `${base}-${i}`;
	return slug;
}

function saveImages(companyId, images) {
	const insert = db.prepare("INSERT OR REPLACE INTO company_images (company_id, name, data) VALUES (?, ?, ?)");
	for (const [name, data] of Object.entries(images)) insert.run(companyId, name, data);
}

export function createCompany(fields, images) {
	return transaction(() => {
		const t = now();
		const { lastInsertRowid } = db
			.prepare(
				`INSERT INTO companies (slug, ${COMPANY_FIELDS.join(", ")}, created_at, updated_at)
				 VALUES (?, ${COMPANY_FIELDS.map(() => "?").join(", ")}, ?, ?)`,
			)
			.run(freeSlug(fields.name), ...COMPANY_FIELDS.map((f) => fields[f]), t, t);
		saveImages(lastInsertRowid, images);
		return getCompany(lastInsertRowid);
	});
}

/** Atualiza a empresa. O endereço (slug) não muda, para não quebrar as etiquetas já impressas. */
export function updateCompany(id, fields, images) {
	return transaction(() => {
		const t = now();
		db.prepare(`UPDATE companies SET ${COMPANY_FIELDS.map((f) => `${f} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(
			...COMPANY_FIELDS.map((f) => fields[f]),
			t,
			id,
		);
		if (images) saveImages(id, images);
		// Marca os cartões como alterados, para a Apple Wallet baixar o visual novo.
		db.prepare("UPDATE clients SET updated_at = ? WHERE company_id = ?").run(t, id);
		return getCompany(id);
	});
}

export function deleteCompany(id) {
	db.prepare("DELETE FROM companies WHERE id = ?").run(id);
}

export function getCompany(id) {
	return db.prepare("SELECT * FROM companies WHERE id = ?").get(id);
}

export function getCompanyBySlug(slug) {
	return db.prepare("SELECT * FROM companies WHERE slug = ?").get(slug);
}

export function listCompanies() {
	return db.prepare("SELECT * FROM companies ORDER BY created_at DESC, id DESC").all();
}

export function getImage(companyId, name) {
	const row = db.prepare("SELECT data FROM company_images WHERE company_id = ? AND name = ?").get(companyId, name);
	return row && Buffer.from(row.data);
}

// ---- Clientes ----

export function createClient(companyId, { name, phone }) {
	const serial = crypto.randomUUID();
	const t = now();
	db.prepare(
		`INSERT INTO clients (serial, company_id, name, phone, auth_token, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
	).run(serial, companyId, name.trim(), normalizePhone(phone), crypto.randomBytes(24).toString("hex"), t, t);
	return getClient(serial);
}

export function getClient(serial) {
	return db.prepare("SELECT * FROM clients WHERE serial = ?").get(serial);
}

export function getClientByPhone(companyId, phone) {
	return db.prepare("SELECT * FROM clients WHERE company_id = ? AND phone = ?").get(companyId, normalizePhone(phone));
}

export function searchClients(companyId, q) {
	const digits = normalizePhone(q);
	const like = `%${String(q).trim()}%`;
	return db
		.prepare(
			`SELECT * FROM clients
			 WHERE company_id = ? AND (name LIKE ? ${digits ? "OR phone LIKE ?" : ""})
			 ORDER BY updated_at DESC LIMIT 20`,
		)
		.all(...(digits ? [companyId, like, `%${digits}%`] : [companyId, like]));
}

function logEvent(serial, type) {
	db.prepare("INSERT INTO events (serial, type, created_at) VALUES (?, ?, ?)").run(serial, type, now());
}

/** Soma um carimbo. Ao completar o cartão, gera um prêmio e zera os carimbos. */
export function addStamp(serial) {
	const c = getClient(serial);
	if (!c) return null;
	let stamps = c.stamps + 1;
	let rewards = c.rewards_available;
	let earnedReward = false;
	if (stamps >= getCompany(c.company_id).stamps_for_reward) {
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

/** Desfaz o último carimbo (caso o atendente toque sem querer). */
export function undoStamp(serial) {
	const c = getClient(serial);
	if (!c) return null;
	let { stamps, rewards_available: rewards } = c;
	if (stamps > 0) stamps -= 1;
	else if (rewards > 0) {
		rewards -= 1;
		stamps = getCompany(c.company_id).stamps_for_reward - 1;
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

/** Clientes da empresa sem visita há `days` dias que ainda não receberam lembrete desde a última visita. */
export function clientsDueForReminder(companyId, days) {
	const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
	return db
		.prepare(
			`SELECT * FROM clients
			 WHERE company_id = ? AND last_visit_at IS NOT NULL AND last_visit_at < ? AND last_reminder_at IS NULL`,
		)
		.all(companyId, cutoff);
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

export function stats(companyId) {
	return db
		.prepare(
			`SELECT COUNT(*) AS clientes,
			        COALESCE(SUM(total_visits), 0) AS carimbos,
			        COALESCE(SUM(rewards_redeemed), 0) AS premios_resgatados
			 FROM clients WHERE company_id = ?`,
		)
		.get(companyId);
}

/** Acesso direto ao banco (scripts e testes). */
export const getDb = () => db;
