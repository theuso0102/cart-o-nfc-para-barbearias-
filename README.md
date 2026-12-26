# Gerador de cartões fidelidade

**Envie a logo da empresa e o cartão fidelidade sai pronto.** O cliente guarda o cartão no celular, quem atende escaneia o QR code para somar um carimbo e o cartão atualiza sozinho.

![Como funciona, em quatro passos: o cliente encosta o celular na etiqueta, faz o cadastro, o barbeiro soma um corte e o cartão atualiza](docs/como-funciona.png)

## Da logo ao cartão

O admin entra em `/admin`, envia a logo e vê o cartão montado na hora. As cores saem da própria logo e podem ser ajustadas antes de salvar.

![Tela do admin com a logo enviada e a prévia do cartão ao lado](docs/admin.png)

Cada empresa ganha o próprio cartão, com as palavras do ramo dela (corte, café, banho, compra):

![Três cartões criados pelo site: uma barbearia, uma cafeteria e um pet shop](docs/cartoes.png)

## Etiqueta NFC no balcão

O cliente encosta o celular na etiqueta, ou aponta a câmera para o QR code, e o cadastro abre. Na próxima vez, abre direto o cartão dele. O site gera a arte de 10 × 15 cm de cada empresa, pronta para imprimir.

![Placa de balcão e adesivo redondo com NFC](docs/etiqueta-nfc.png)

> A etiqueta só guarda o link do site. O carimbo é sempre dado por quem atende, pelo QR code. Usar o NFC dentro da Apple Wallet ou do Google Wallet exigiria aprovação e maquininhas compatíveis.

## Funcionalidades

- **Acesso admin** com senha: criar, editar e excluir empresas.
- **Cartão a partir da logo** (PNG, JPG, WebP ou SVG): corta as sobras, escolhe as cores, garante contraste para leitura e gera os tamanhos que cada carteira digital pede.
- **Painel de quem atende**, um por empresa, com PIN: leitor de QR code, busca, +1 carimbo, desfazer, resgatar prêmio e envio do link pelo WhatsApp.
- **Cartão web (PWA)**: fica na tela inicial do celular e recebe avisos por Web Push.
- **Google Wallet** e **Apple Wallet**: ligam quando as credenciais são configuradas.
- **Lembrete automático** para quem some (21 dias, ou o prazo de cada empresa).

## Rodar no computador

Requer Node.js 22.13 ou mais novo.

```bash
npm install
cp .env.example .env           # preencha ADMIN_PASSWORD e SESSION_SECRET
npm run chaves-avisos          # opcional: copie as duas linhas para o .env
npm run exemplo                # opcional: cria a Gasques Barbearia de demonstração
npm start                      # http://localhost:3000/admin
npm test
```

| Endereço | Para quem |
| --- | --- |
| `/admin` | admin, cria as empresas |
| `/e/<empresa>` | cliente, faz o cadastro (é o link da etiqueta) |
| `/e/<empresa>/painel` | quem atende, soma os carimbos |
| `/e/<empresa>/etiqueta` | arte do balcão para imprimir |
| `/cartao/<id>` | cartão de um cliente |

## Tecnologias

- **Node.js 22** e **Express 5**
- **SQLite** nativo do Node (`node:sqlite`), sem servidor de banco
- **sharp** para ler a logo, tirar as cores e gerar as imagens
- **Google Wallet API** (JWT e REST) e **passkit-generator** com APNs para a Apple Wallet
- **Web Push** e Service Worker
- HTML, CSS e JavaScript puros, sem build
- Testes com `node:test`

```
src/server.js          monta o site
src/routes/admin.js    login do admin e cadastro das empresas
src/routes/cliente.js  cadastro, cartão e etiqueta
src/routes/painel.js   painel de quem atende
src/routes/apple.js    web service da Apple Wallet
src/branding.js        da logo às cores e imagens do cartão
src/segments.js        palavras e ícone de cada ramo
src/auth.js            senha, PIN, sessões e limite de tentativas
src/db.js              banco SQLite
src/notify.js          leva cada mudança para Google, Apple e navegador
src/reminders.js       lembretes de retorno
public/                páginas
```

**Segurança:** PIN guardado com scrypt, sessões em cookie assinado (`HttpOnly`, `SameSite=Strict`), login travado após 5 erros e cada painel só enxerga os clientes da própria empresa.

## Colocar no ar

Os avisos e a câmera do painel precisam de **HTTPS**. Railway, Render e Fly.io servem. Configure lá as variáveis do `.env`, com `PUBLIC_URL` igual ao endereço final, e use um disco persistente para a pasta `data/`, onde ficam o banco e as logos.

## Configurar o Google Wallet (gratuito)

1. Em [Google Pay & Wallet Console](https://pay.google.com/business/console), ative a **Google Wallet API** e anote o **Issuer ID** (`GOOGLE_ISSUER_ID`).
2. No [Google Cloud Console](https://console.cloud.google.com/), crie um projeto, ative a **Google Wallet API**, crie uma **Service Account** e salve a chave JSON em `certs/google-service-account.json`.
3. No Wallet Console, em **Users**, convide o e-mail da service account como **Developer**.
4. Reinicie o site. Cada empresa nova já entra no Google sozinha. Para as criadas antes, rode `npm run google:programas`.
5. No começo só usuários de teste conseguem salvar o cartão. Para liberar para todos, peça **acesso de publicação** no Wallet Console.

## Ligar a Apple Wallet depois (conta Apple Developer, US$ 99/ano)

1. Em [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list/passTypeId), crie um **Pass Type ID** (ex.: `pass.com.suaempresa.fidelidade`) e coloque em `APPLE_PASS_TYPE_ID`.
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

## Próximos passos

- Relatórios por empresa: quem mais volta e quem sumiu
- Um login de admin para cada pessoa da equipe
