import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import jwt from "jsonwebtoken";

// ---- Ambiente de teste: certificados autoassinados e conta Google falsa ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fidelidade-"));
const ssl = (...args) => execFileSync("openssl", args, { stdio: "pipe" });
ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=Teste WWDR",
	"-keyout", path.join(tmp, "wwdr.key"), "-out", path.join(tmp, "wwdr.pem"));
ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=Pass Type ID: pass.teste",
	"-keyout", path.join(tmp, "signerKey.pem"), "-out", path.join(tmp, "signerCert.pem"));
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
fs.writeFileSync(
	path.join(tmp, "sa.json"),
	JSON.stringify({
		client_email: "teste@projeto.iam.gserviceaccount.com",
		private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
	}),
);

Object.assign(process.env, {
	PUBLIC_URL: "https://cartao.exemplo.com",
	SHOP_NAME: "Barbearia Teste",
	STAMPS_FOR_REWARD: "3",
	STAFF_PIN: "1234",
	SESSION_SECRET: "segredo",
	SHOP_LAT: "-25.43",
	SHOP_LNG: "-49.27",
	APPLE_PASS_TYPE_ID: "pass.teste",
	APPLE_TEAM_ID: "ABCDE12345",
	APPLE_SIGNER_CERT: path.join(tmp, "signerCert.pem"),
	APPLE_SIGNER_KEY: path.join(tmp, "signerKey.pem"),
	APPLE_WWDR_CERT: path.join(tmp, "wwdr.pem"),
	GOOGLE_ISSUER_ID: "3388000000000000000",
	GOOGLE_SERVICE_ACCOUNT: path.join(tmp, "sa.json"),
	REMINDER_DAYS: "21",
	BRAND_ACCENT_COLOR: "#e63946",
	VAPID_PUBLIC_KEY: "BCDLRryzRYFHxIYZuOMeKuSh3UAZUGhRlakVujC2TPmfE1aaPcu21ZfNdbiE-QYYLl3mqUts6bF-FoVDCsqFgmI",
	VAPID_PRIVATE_KEY: "qFZflOezmns7yEhLGUSkP4XqmzxtwLfarc8pQa29lMU",
});

const db = await import("../src/db.js");
const { createApp } = await import("../src/server.js");
const { adapters } = await import("../src/notify.js");
const { runReminders } = await import("../src/reminders.js");
const google = await import("../src/google.js");

// Troca Apple/Google por versões falsas que só registram as chamadas.
const calls = [];
adapters.apple = { pushUpdate: async (serial) => (calls.push(["apple", serial]), { sent: 1 }) };
adapters.webpush = { notify: async (c, n) => (calls.push(["web", c.serial, n.body]), { sent: 1 }) };
adapters.google = { updateObject: async (c, n) => (calls.push(["google", c.serial, n?.body]), { updated: true }) };

let server, base, cookie;
before(async () => {
	db.openDb(":memory:");
	server = createApp().listen(0);
	await new Promise((r) => server.once("listening", r));
	base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
	server.close();
	fs.rmSync(tmp, { recursive: true, force: true });
});

const req = (p, opts = {}) =>
	fetch(base + p, {
		...opts,
		redirect: "manual",
		headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...opts.headers },
		body: opts.body ? JSON.stringify(opts.body) : undefined,
	});

let client;

test("cliente se cadastra e não duplica telefone", async () => {
	const r = await req("/api/cadastro", { method: "POST", body: { name: "João Silva", phone: "(41) 99999-0000" } });
	assert.equal(r.status, 201);
	client = await r.json();
	assert.equal(client.phone, "41999990000");
	assert.equal(client.cardUrl, `https://cartao.exemplo.com/cartao/${client.serial}`);

	const dup = await req("/api/cadastro", { method: "POST", body: { name: "Outro", phone: "41 99999 0000" } });
	assert.equal(dup.status, 409);

	const bad = await req("/api/cadastro", { method: "POST", body: { name: "A", phone: "123" } });
	assert.equal(bad.status, 400);
});

test("painel exige PIN", async () => {
	assert.equal((await req("/api/painel/resumo")).status, 401);
	assert.equal((await req("/api/painel/login", { method: "POST", body: { pin: "0000" } })).status, 401);
	const ok = await req("/api/painel/login", { method: "POST", body: { pin: "1234" } });
	assert.equal(ok.status, 200);
	cookie = ok.headers.get("set-cookie").split(";")[0];
	assert.equal((await req("/api/painel/resumo")).status, 200);
	assert.equal((await req("/api/painel/resumo", { headers: { Cookie: "painel=123.falso" } })).status, 401);
});

test("carimbos, prêmio, resgate e desfazer", async () => {
	calls.length = 0;
	let c;
	for (let i = 0; i < 3; i++) c = await (await req(`/api/painel/clientes/${client.serial}/carimbo`, { method: "POST" })).json();
	assert.equal(c.stamps, 0);
	assert.equal(c.rewardsAvailable, 1);
	assert.equal(c.earnedReward, true);
	assert.equal(c.totalVisits, 3);
	assert.deepEqual(calls.filter((x) => x[0] === "apple").length, 3);
	assert.match(calls.at(-1)[2], /completou o cartão/);

	c = await (await req(`/api/painel/clientes/${client.serial}/desfazer`, { method: "POST" })).json();
	assert.equal(c.stamps, 2);
	assert.equal(c.rewardsAvailable, 0);

	c = await (await req(`/api/painel/clientes/${client.serial}/carimbo`, { method: "POST" })).json();
	assert.equal(c.rewardsAvailable, 1);
	const r = await req(`/api/painel/clientes/${client.serial}/resgatar`, { method: "POST" });
	assert.equal(r.status, 200);
	assert.equal((await r.json()).rewardsAvailable, 0);
	assert.equal((await req(`/api/painel/clientes/${client.serial}/resgatar`, { method: "POST" })).status, 400);

	const found = await (await req(`/api/painel/clientes?q=9999`)).json();
	assert.equal(found.length, 1);
});

test("gera o .pkpass assinado com os dados do cliente", async () => {
	const r = await req(`/cartao/${client.serial}/apple.pkpass`);
	assert.equal(r.status, 200);
	assert.equal(r.headers.get("content-type"), "application/vnd.apple.pkpass");
	const file = path.join(tmp, "p.pkpass");
	fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
	const list = execFileSync("unzip", ["-Z1", file]).toString().split("\n");
	for (const f of ["pass.json", "manifest.json", "signature", "icon.png", "logo.png"]) assert.ok(list.includes(f), f);

	const pass = JSON.parse(execFileSync("unzip", ["-p", file, "pass.json"]).toString());
	assert.equal(pass.serialNumber, client.serial);
	assert.equal(pass.webServiceURL, "https://cartao.exemplo.com/apple");
	assert.equal(pass.barcodes[0].message, client.serial);
	assert.equal(pass.storeCard.primaryFields[0].value, "0 de 3");
	assert.equal(pass.locations[0].latitude, -25.43);

	const manifest = JSON.parse(execFileSync("unzip", ["-p", file, "manifest.json"]).toString());
	const sha1 = crypto.createHash("sha1").update(execFileSync("unzip", ["-p", file, "pass.json"])).digest("hex");
	assert.equal(manifest["pass.json"], sha1);
});

test("web service da Apple: registro, lista e download", async () => {
	const c = db.getClient(client.serial);
	const auth = { Authorization: `ApplePass ${c.auth_token}` };
	const regPath = `/apple/v1/devices/dev1/registrations/pass.teste/${c.serial}`;

	assert.equal((await req(regPath, { method: "POST", body: { pushToken: "tok" }, headers: { Authorization: "ApplePass errado" } })).status, 401);
	assert.equal((await req(regPath, { method: "POST", body: { pushToken: "tok" }, headers: auth })).status, 201);
	assert.equal((await req(regPath, { method: "POST", body: { pushToken: "tok" }, headers: auth })).status, 200);
	assert.deepEqual(db.applePushTokens(c.serial), ["tok"]);

	const list = await req(`/apple/v1/devices/dev1/registrations/pass.teste`);
	assert.equal(list.status, 200);
	const body = await list.json();
	assert.deepEqual(body.serialNumbers, [c.serial]);
	assert.equal((await req(`/apple/v1/devices/dev1/registrations/pass.teste?passesUpdatedSince=${body.lastUpdated}`)).status, 204);

	const pass = await req(`/apple/v1/passes/pass.teste/${c.serial}`, { headers: auth });
	assert.equal(pass.status, 200);
	const notModified = await req(`/apple/v1/passes/pass.teste/${c.serial}`, {
		headers: { ...auth, "If-Modified-Since": pass.headers.get("last-modified") },
	});
	assert.equal(notModified.status, 304);

	assert.equal((await req(regPath, { method: "DELETE", headers: auth })).status, 200);
	assert.deepEqual(db.applePushTokens(c.serial), []);
});

test("link do Google Wallet leva um JWT válido com o cartão", async () => {
	const r = await req(`/cartao/${client.serial}/google`);
	assert.equal(r.status, 302);
	const url = r.headers.get("location");
	assert.match(url, /^https:\/\/pay\.google\.com\/gp\/v\/save\//);
	const payload = jwt.verify(url.split("/").pop(), publicKey.export({ type: "spki", format: "pem" }), { algorithms: ["RS256"] });
	const obj = payload.payload.loyaltyObjects[0];
	assert.equal(obj.id, `3388000000000000000.${client.serial}`);
	assert.equal(obj.classId, "3388000000000000000.fidelidade");
	assert.equal(obj.barcode.value, client.serial);
	assert.equal(obj.accountName, "João Silva");
	assert.deepEqual(google.loyaltyClass().merchantLocations, [{ latitude: -25.43, longitude: -49.27 }]);
});

test("lembrete sai uma vez para quem sumiu há 21 dias", async () => {
	calls.length = 0;
	const old = new Date(Date.now() - 25 * 86400_000).toISOString();
	db.getDb().prepare("UPDATE clients SET last_visit_at = ?, last_reminder_at = NULL WHERE serial = ?").run(old, client.serial);

	assert.equal(await runReminders(), 1);
	const c = db.getClient(client.serial);
	assert.match(c.message, /Faz 25 dias do seu último corte/);
	assert.ok(calls.some((x) => x[0] === "apple"));
	assert.match(calls.find((x) => x[0] === "google")[2], /Faz 25 dias/);

	assert.equal(await runReminders(), 0, "não repete o lembrete");

	// Depois de um novo corte, o ciclo recomeça.
	await req(`/api/painel/clientes/${client.serial}/carimbo`, { method: "POST" });
	assert.equal(db.getClient(client.serial).last_reminder_at, null);
	assert.equal(await runReminders(), 0, "visita recente não recebe lembrete");
});

test("cartão web: página com a marca, manifest e inscrição de avisos", async () => {
	const html = await (await req(`/cartao/${client.serial}`)).text();
	assert.match(html, /<title>Cartão fidelidade · Barbearia Teste<\/title>/);
	assert.match(html, /--accent: #e63946/);
	assert.match(html, new RegExp(`/cartao/${client.serial}/manifest.webmanifest`));

	const mf = await (await req(`/cartao/${client.serial}/manifest.webmanifest`)).json();
	assert.equal(mf.start_url, `/cartao/${client.serial}`);
	assert.equal(mf.display, "standalone");

	const loja = await (await req("/api/loja")).json();
	assert.ok(loja.webPushKey);

	const sub = { endpoint: "https://push.exemplo.com/abc", keys: { p256dh: "x", auth: "y" } };
	assert.equal((await req(`/api/cartao/${client.serial}/avisos`, { method: "POST", body: { subscription: {} } })).status, 400);
	assert.equal((await req(`/api/cartao/${client.serial}/avisos`, { method: "POST", body: { subscription: sub } })).status, 201);
	assert.equal(db.webPushSubscriptions(client.serial).length, 1);

	calls.length = 0;
	await req(`/api/painel/clientes/${client.serial}/carimbo`, { method: "POST" });
	assert.match(calls.find((x) => x[0] === "web")[2], /Corte registrado/);
	assert.equal((await req("/sw.js")).status, 200);
});

test("nome com HTML não quebra a página", async () => {
	const r = await req("/api/cadastro", { method: "POST", body: { name: "<script>x</script>", phone: "41911112222" } });
	const c = await r.json();
	const html = await (await req(`/cartao/${c.serial}`)).text();
	assert.ok(!html.includes("<script>x</script>"));
});
