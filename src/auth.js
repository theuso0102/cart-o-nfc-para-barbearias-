import crypto from "node:crypto";
import { config } from "./config.js";

const secret = config.sessionSecret || crypto.randomBytes(32).toString("hex");

const safeEqual = (a, b) => {
	const x = crypto.createHash("sha256").update(String(a)).digest();
	const y = crypto.createHash("sha256").update(String(b)).digest();
	return crypto.timingSafeEqual(x, y);
};

// ---------- PIN das empresas ----------

export function hashPin(pin) {
	const salt = crypto.randomBytes(16).toString("hex");
	return `${salt}:${crypto.scryptSync(pin, salt, 32).toString("hex")}`;
}

export function checkPin(pin, stored) {
	const [salt, hash] = stored.split(":");
	return safeEqual(crypto.scryptSync(String(pin), salt, 32).toString("hex"), hash);
}

export const checkAdminPassword = (password) => safeEqual(password, config.adminPassword);

// ---------- Sessão em cookie assinado ----------
// `subject` diz de quem é a sessão ("admin" ou "painel:<empresa>") e `key` é a senha
// atual: trocar a senha ou o PIN derruba as sessões antigas.

const sign = (subject, key, exp) =>
	crypto.createHmac("sha256", secret).update(JSON.stringify([subject, key, exp])).digest("base64url");

export function startSession(res, cookie, subject, key, hours) {
	const exp = String(Date.now() + hours * 3600_000);
	const secure = config.publicUrl.startsWith("https") ? "; Secure" : "";
	res.append(
		"Set-Cookie",
		`${cookie}=${exp}.${sign(subject, key, exp)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${hours * 3600}${secure}`,
	);
}

export const endSession = (res, cookie) =>
	res.append("Set-Cookie", `${cookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);

export function hasSession(req, cookie, subject, key) {
	const raw = (req.get("Cookie") || "")
		.split(";")
		.map((s) => s.trim())
		.find((s) => s.startsWith(`${cookie}=`));
	const [exp, sig] = (raw?.slice(cookie.length + 1) || "").split(".");
	return Boolean(exp && sig && Number(exp) > Date.now() && safeEqual(sig, sign(subject, key, exp)));
}

// ---------- Limite de tentativas ----------

const MAX_TRIES = 5;
const WAIT_MS = 5 * 60_000;
const attempts = new Map();

/** Confere uma senha, travando por alguns minutos depois de 5 erros seguidos. */
export function guardLogin(req, res, scope, check, wrongMessage) {
	const key = `${scope}|${req.ip}`;
	const a = attempts.get(key) || { n: 0, until: 0 };
	if (a.until > Date.now()) {
		res.status(429).json({ error: "Muitas tentativas. Espere alguns minutos." });
		return false;
	}
	if (check()) {
		attempts.delete(key);
		return true;
	}
	a.n += 1;
	if (a.n >= MAX_TRIES) Object.assign(a, { n: 0, until: Date.now() + WAIT_MS });
	attempts.set(key, a);
	res.status(401).json({ error: wrongMessage });
	return false;
}
