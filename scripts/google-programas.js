// Cria no Google Wallet o programa de cada empresa já cadastrada.
// Só é preciso rodar uma vez, se as empresas foram criadas antes de configurar o Google.
import * as db from "../src/db.js";
import { googleEnabled } from "../src/config.js";
import { ensureClass } from "../src/google.js";

if (!googleEnabled()) {
	console.error("Configure GOOGLE_ISSUER_ID e a chave da service account no .env.");
	process.exit(1);
}
db.openDb();
for (const company of db.listCompanies()) {
	console.log(`${company.name}: ${await ensureClass(company)}`);
}
