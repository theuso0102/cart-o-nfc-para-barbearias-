// Cria a Gasques Barbearia, a empresa de demonstração. Uso: npm run exemplo [PIN]
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../src/config.js";
import * as db from "../src/db.js";
import { buildImages, readLogo } from "../src/branding.js";
import { hashPin } from "../src/auth.js";

const pin = process.argv[2] ?? String(crypto.randomInt(100000, 1000000));
db.openDb();
const { logo } = await readLogo(fs.readFileSync(path.join(ROOT, "exemplos", "gasques-logo.png")));
const company = db.createCompany(
	{
		name: "Gasques Barbearia",
		segment: "barbearia",
		stamps_for_reward: 10,
		reward_text: "Corte grátis",
		card_color: "#000000",
		accent_color: "#c6a869",
		address: "",
		phone: "",
		instagram: "",
		latitude: null,
		longitude: null,
		reminder_days: 21,
		pin_hash: hashPin(pin),
	},
	await buildImages(logo, "#000000"),
);
console.log(`Criada: /e/${company.slug} (painel em /e/${company.slug}/painel, PIN ${pin})`);
