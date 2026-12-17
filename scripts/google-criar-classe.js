// Cria (ou atualiza) o programa de fidelidade no Google Wallet. Rode uma vez depois de configurar o .env:
//   npm run google:classe
import { googleEnabled } from "../src/config.js";
import { ensureClass, classId } from "../src/google.js";

if (!googleEnabled()) {
	console.error("Configure GOOGLE_ISSUER_ID e o arquivo da service account no .env primeiro.");
	process.exit(1);
}
const r = await ensureClass();
console.log(`Classe ${classId()} ${r === "created" ? "criada" : "atualizada"}.`);
