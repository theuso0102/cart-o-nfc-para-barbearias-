# Cartão fidelidade digital para barbearias

Cartão fidelidade que fica no celular do cliente: **Google Wallet** no Android, **cartão web na tela inicial** no iPhone e **Apple Wallet** pronta para ligar quando houver conta Apple Developer. O barbeiro escaneia o QR code, soma um corte e o cliente recebe um aviso na hora.

Primeiro cliente: **Gasques Barbearia** (tema preto e dourado).

<p align="center">
  <img src="docs/cadastro.png" width="260" alt="Cadastro do cliente" />
  <img src="docs/cartao.png" width="260" alt="Cartão do cliente" />
  <img src="docs/painel.png" width="260" alt="Painel do barbeiro" />
</p>

## Como funciona

1. O cliente escaneia o QR code do balcão (ou recebe o link no WhatsApp), coloca nome e celular.
2. Ele salva o cartão: **Adicionar ao Google Wallet** no Android, ou **Compartilhar → Adicionar à Tela de Início** no iPhone.
3. A cada corte, o barbeiro abre o **painel** no celular, escaneia o QR code e toca em **+1 corte**.
4. O cartão atualiza sozinho e o cliente recebe um aviso: "Corte registrado! Agora você tem 7 de 10".
5. Ao completar, o prêmio é liberado e o barbeiro resgata pelo painel.
6. Quem fica 21 dias sem aparecer recebe um lembrete automático para voltar.

## Funcionalidades

- **Google Wallet**: cartão de fidelidade com QR code, pontos, mensagens e localização da barbearia.
- **Cartão web (PWA)** para iPhone: salvo na tela inicial com o ícone da barbearia, recebe avisos por Web Push (iOS 16.4+).
- **Apple Wallet**: geração do `.pkpass` assinado, web service de atualização e push via APNs. Liga sozinha quando os certificados são configurados.
- **Painel do barbeiro**: login com PIN, leitor de QR pela câmera, busca por nome ou telefone, +1 corte, desfazer, resgatar prêmio, cadastro no balcão e envio do link pelo WhatsApp.
- **Lembretes de retorno** automáticos, uma vez por visita.
- **Marca configurável**: nome, logo, cores, prêmio e quantidade de cortes pelo `.env`.

> **Por que QR code e não NFC?** Passes com NFC exigem aprovação da Apple (certificado NFC) e maquininhas certificadas (Apple VAS / Google Smart Tap), que as maquininhas comuns de barbearia não têm. O QR code funciona com qualquer celular hoje.

## Tecnologias

- **Node.js 22** + **Express 5**
- **SQLite** nativo do Node (`node:sqlite`), sem servidor de banco
- [`passkit-generator`](https://github.com/alexandercerutti/passkit-generator) para os passes da Apple, `http2` nativo para o APNs
- **Google Wallet API** (JWT "Save to Google Wallet" + REST com service account)
- **Web Push** (VAPID) + Service Worker para os avisos no navegador
- Front-end em HTML, CSS e JavaScript puros, sem build
- Testes com `node:test` (cadastro, painel, carimbos, `.pkpass` assinado, web service da Apple, JWT do Google, lembretes, PWA)

## Arquitetura

```
Cliente (celular)                 Servidor (Node.js)                    Serviços
─────────────────                 ──────────────────                    ────────
/            cadastro  ─────────▶  POST /api/cadastro ─▶ SQLite
/cartao/:id  cartão web ◀────────  manifest + service worker
             Google Wallet ◀─────  JWT assinado ─────────────────────▶  Google Wallet API
             Apple Wallet  ◀─────  .pkpass assinado + /apple/v1/... ◀─  iPhone (web service)

Barbeiro
/painel  ── escaneia QR ────────▶  POST /api/painel/clientes/:id/carimbo
                                    └─ notify.js ──┬─ Google: PATCH objeto + mensagem
                                                   ├─ Apple: push APNs → iPhone baixa o passe novo
                                                   └─ Web Push → aviso no cartão web
reminders.js (todo dia) ─ clientes sem corte há N dias ─▶ mesmo caminho de aviso
```

```
src/server.js     rotas (cliente, painel, web service da Apple)
src/db.js         banco SQLite (clientes, eventos, aparelhos, inscrições de aviso)
src/apple.js      gera o .pkpass e envia push (APNs)
src/google.js     classe e objeto do Google Wallet, link de salvar, atualização
src/webpush.js    avisos pelo navegador (cartão web)
src/notify.js     propaga cada mudança para Google, Apple e navegador
src/reminders.js  lembretes diários de retorno
public/           páginas (cadastro, cartão, painel) e service worker
test/             testes automatizados
```

## Rodar no computador

Requer Node.js 22.13 ou mais novo.

```bash
npm install
cp exemplos/gasques.env .env   # ou .env.example para outra barbearia
echo "STAFF_PIN=1234" >> .env
npm run chaves-avisos >> .env  # chaves dos avisos pelo navegador
npm start                      # http://localhost:3000
npm test
```

Telas: `/` (cadastro), `/cartao/<id>` (cartão do cliente) e `/painel` (barbeiro).

## Colocar no ar para a demonstração

O cartão web e os avisos precisam de **HTTPS**. Opções simples: Railway, Render ou Fly.io. Configure as variáveis do `.env` no painel do serviço e use um disco persistente para a pasta `data/` (banco SQLite).

Na barbearia: imprima um QR code apontando para o endereço do site e deixe no balcão. O barbeiro salva `/painel` na tela inicial do celular.

## Configurar o Google Wallet (gratuito)

1. Em [Google Pay & Wallet Console](https://pay.google.com/business/console), ative a **Google Wallet API** e anote o **Issuer ID** (`GOOGLE_ISSUER_ID`).
2. No [Google Cloud Console](https://console.cloud.google.com/), crie um projeto, ative a **Google Wallet API**, crie uma **Service Account** e salve a chave JSON em `certs/google-service-account.json`.
3. No Wallet Console, em **Users**, convide o e-mail da service account como **Developer**.
4. Crie o programa de fidelidade: `npm run google:classe`.
5. No começo só usuários de teste conseguem salvar o cartão. Para liberar para todos, peça **acesso de publicação** no Wallet Console.

## Ligar a Apple Wallet depois (conta Apple Developer, US$ 99/ano)

1. Em [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list/passTypeId), crie um **Pass Type ID** (ex.: `pass.com.gasques.fidelidade`) e coloque em `APPLE_PASS_TYPE_ID`.
2. Gere a chave e o pedido de certificado:
   ```bash
   mkdir -p certs
   openssl req -new -newkey rsa:2048 -nodes -keyout certs/signerKey.pem -out certs/pass.csr -subj "/CN=Cartao Fidelidade"
   ```
3. No Pass Type ID, clique em **Create Certificate**, envie o `pass.csr`, baixe o `pass.cer` e converta:
   `openssl x509 -inform der -in pass.cer -out certs/signerCert.pem`
4. Baixe o **Apple WWDR G4** em [apple.com/certificateauthority](https://www.apple.com/certificateauthority/) e converta:
   `openssl x509 -inform der -in AppleWWDRCAG4.cer -out certs/wwdr.pem`
5. Coloque o **Team ID** em `APPLE_TEAM_ID` e reinicie. O botão "Adicionar à Apple Wallet" aparece sozinho no iPhone.

## Personalizar a marca

- Logo do site: `public/brand/logo.png` (fundo transparente). Ícone da tela inicial: `public/brand/icon.png` (quadrado).
- Imagens do passe: `assets/pass/` (icon 29/58/87 px, logo 160x50/320x100/480x150) e `public/logo-google.png` (660x660).
- Cores, nome, prêmio, quantidade de cortes, endereço e textos: `.env` (veja `.env.example`).
- Lembretes: `REMINDER_DAYS` (0 desliga), `REMINDER_HOUR`, `REMINDER_MESSAGE` (aceita `{dias}` e `{nome}`).

## Próximos passos

- Painel com relatórios (clientes que mais voltam, clientes sumidos)
- Vários barbeiros e várias barbearias no mesmo sistema
- Passe com NFC quando houver maquininha compatível
