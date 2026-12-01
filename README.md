<div align="center">

<img src="icons/icon.svg" width="96" height="96" alt="">

<h1>VOD Unmuter para Twitch</h1>

<p>Recupera o áudio mutado dos VODs da Twitch e mostra na barra de progresso quais trechos voltaram a ter som.</p>

<p>
  <a href="https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/"><img src="https://img.shields.io/badge/Firefox-Instalar%20na%20loja-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Instalar no Firefox"></a>
  &nbsp;
  <a href="https://github.com/tue038/twitch-vod-unmuter/releases/latest"><img src="https://img.shields.io/badge/Chrome%20%C2%B7%20Edge%20%C2%B7%20Brave-Baixar-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Baixar para Chrome, Edge e Brave"></a>
</p>

<p>
  <a href="https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/"><img src="https://img.shields.io/amo/v/vod-unmuter-for-twitch?label=Firefox%20Add-ons&color=FF7139" alt="Firefox Add-ons"></a>
  <a href="https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/"><img src="https://img.shields.io/amo/users/vod-unmuter-for-twitch?label=usu%C3%A1rios" alt="Usuários"></a>
  <a href="https://github.com/tue038/twitch-vod-unmuter/releases/latest"><img src="https://img.shields.io/github/v/release/tue038/twitch-vod-unmuter?label=release" alt="Release"></a>
  <a href="https://github.com/tue038/twitch-vod-unmuter/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/tue038/twitch-vod-unmuter/ci.yml?branch=main&label=testes" alt="Testes"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MPL%202.0-blue" alt="MPL 2.0"></a>
</p>

<p><a href="README.en.md">Read in English</a></p>

<img src="docs/popup-light.png" alt="Popup da extensão no tema claro" width="340">
&nbsp;&nbsp;
<img src="docs/popup-dark.png" alt="Popup da extensão no tema escuro" width="340">

</div>

## Navegadores

| Navegador | Como instalar | Atualizações |
|---|---|---|
| **Firefox** (computador e Android) | [Loja do Firefox](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/) | automáticas |
| **Chrome, Edge, Brave, Opera** e outros baseados no Chromium | [Zip na página de Releases](https://github.com/tue038/twitch-vod-unmuter/releases/latest) ([passo a passo](#chrome-edge-brave-e-opera)) | manuais |

## Funcionalidades

- **Desmuta VODs automaticamente:** antes de o player receber a lista de trechos do vídeo, a
  extensão confere quais trechos mutados ainda têm o original no servidor e troca por eles.
- **Destaque na barra de progresso:**
  - **verde:** trecho recuperado, com o áudio original
  - **verde listrado:** achado depois que o vídeo começou (recarregue a página para ouvir)
  - **vermelho:** continua mutado, porque o original não existe mais
  - **cinza:** ainda verificando
- **Contador no ícone** com quantos trechos foram recuperados na aba.
- **Popup** com o resumo do VOD e interruptores para ligar ou desligar a desmutação e o destaque.
- **Não trava o player se a Twitch apagar um trecho durante o vídeo:** o player recebe a versão
  mutada daquele trecho e o vídeo continua.
- Textos em **português e inglês**.
- **Não coleta nenhum dado.** As únicas requisições extras vão para o próprio CDN da Twitch.

## Avisos

- As versões sem mute às vezes ficam disponíveis por até 24 horas depois do fim da live, mas a
  Twitch pode removê-las a qualquer momento, às vezes em poucas horas. Isso varia de VOD para VOD.
- Em VODs com mais de 24 horas, não espere recuperar o áudio.
- A extensão não decide quais trechos são mutados. Se um trecho continua mutado, o áudio original
  não está mais nos servidores da Twitch e não há o que fazer.

## Instalação

### Firefox

Instale pela loja oficial:
**[addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)**

É a versão assinada pela Mozilla: fica instalada de vez e recebe as atualizações
automaticamente. Funciona no Firefox 140 ou mais novo no computador e no Firefox para Android.

Também dá para baixar o mesmo `.xpi` assinado na página de [Releases](https://github.com/tue038/twitch-vod-unmuter/releases/latest) e
instalar arrastando o arquivo para a janela do Firefox. Nesse caso, as atualizações também
chegam pela loja.

### Chrome, Edge, Brave e Opera

A versão para Chrome ainda não está na Chrome Web Store. Para instalar:

1. Na página de [Releases](https://github.com/tue038/twitch-vod-unmuter/releases/latest), baixe o arquivo
   `vod_unmuter_for_twitch-chrome-X.Y.Z.zip` e descompacte numa pasta que você não vai apagar.
2. Abra `chrome://extensions` (no Edge, `edge://extensions`).
3. Ligue o **Modo do desenvolvedor**, no canto da página.
4. Clique em **Carregar sem compactação** e escolha a pasta descompactada.

A extensão fica instalada mesmo depois de fechar o navegador. Como não vem da loja, ela não se
atualiza sozinha: para uma versão nova, baixe o zip novo e substitua a pasta. Requer Chrome 111 ou
mais novo.

### A partir do código (para desenvolvedores)

O código deste repositório não vem assinado, e o Firefox só instala de vez extensões assinadas
pela Mozilla. Por isso, carregar a partir do código serve só para testar ou modificar a extensão:

1. Baixe ou clone este repositório.
2. No Firefox, abra `about:debugging#/runtime/this-firefox`.
3. Clique em **Carregar extensão temporária…** e escolha o arquivo `manifest.json`.

A instalação temporária some quando o Firefox é fechado. Para uso no dia a dia, instale pela loja.

No Chrome, rode `npm run build:chrome` e carregue a pasta `dist/chrome` com **Carregar sem
compactação**.

## Como funciona

Os VODs da Twitch usam **HLS**: o vídeo é dividido em trechos de poucos segundos (`0.ts`,
`1.ts`, …) listados num arquivo de playlist (`.m3u8`). Quando um trecho é mutado por direitos
autorais, ele passa a se chamar `N-muted.ts`, mas por algum tempo o original continua no servidor.

1. **Intercepta a playlist.** Com `webRequest.filterResponseData`, a página de fundo segura a
   resposta da playlist antes de ela chegar ao player.
2. **Procura os originais.** Para cada `N-muted.ts`, faz uma requisição `HEAD` para `N.ts` e
   `N-unmuted.ts` no mesmo diretório do CDN. São até 12 verificações em paralelo, com cache.
3. **Reescreve a playlist** apontando para os originais encontrados e entrega ao player. Se a
   verificação passar de 15 segundos, a playlist é liberada com o que já foi achado.
4. **Reaproveita resultados.** O player recarrega a playlist de tempos em tempos. Nessas recargas
   a extensão responde em até 2 segundos com o que já sabe, para não derrubar o player.
5. **Rede de segurança.** Se um trecho recuperado sumir durante a reprodução (resposta 403, 404
   ou 410, ou erros de rede repetidos), o pedido é redirecionado para a versão mutada.
6. **Desenha o resultado.** O content script recebe o estado e desenha as faixas coloridas sobre
   a barra de progresso do player.

### No Chrome

O Chrome (Manifest V3) não permite que uma extensão altere a resposta de uma requisição de rede,
então o passo 1 é feito de outro jeito. Os passos 2 a 6 são os mesmos, e a lógica fica em
`chrome/core.js`, que não depende de nenhuma API de extensão.

- O `chrome/inject.js` roda no contexto da própria página da Twitch (*MAIN world*), antes do
  player carregar, e substitui o construtor `Worker`.
- O player da Twitch baixa o vídeo dentro de um Web Worker. Quando ele cria esse worker, o código
  da extensão roda primeiro lá dentro e troca o `fetch` por uma versão que reescreve a playlist e
  aplica a rede de segurança.
- O estado sai do worker por `postMessage`, passa pelo `chrome/bridge.js` (mundo isolado) e chega
  ao service worker (`chrome/background.js`), que atualiza o ícone, o popup e o destaque na barra.

## Desenvolvimento

Requer [Node.js](https://nodejs.org) 20 ou mais novo.

```bash
npm install      # instala o web-ext (ferramenta oficial da Mozilla)
npm test         # roda os testes automáticos
npm run lint     # valida a extensão com as regras da Mozilla
npm start        # abre um Firefox limpo com a extensão carregada
npm run build    # gera o .zip para enviar à loja (pasta web-ext-artifacts/)
npm run build:chrome  # gera a versão Chrome em dist/chrome e o zip em dist/
```

Os testes usam só o executor nativo do Node (`node:test`). O `background.js` roda num contexto
isolado (`node:vm`) com uma API `browser` falsa e um CDN simulado, o que permite testar a troca
de trechos, o cache das recargas e a rede de segurança sem abrir o navegador. O núcleo do Chrome
(`chrome/core.js`) é testado direto no Node, com `fetch` e `Response` nativos.

A cada push, o GitHub Actions roda os testes e o lint e gera a versão Chrome, que fica disponível
para download na página da execução (artefato `chrome-extension`).

### Publicar uma versão nova

1. Aumente `version` no `manifest.json` (e no `package.json`) e descreva as mudanças no `CHANGELOG.md`.
2. Rode `npm run build` e envie o zip em addons.mozilla.org. Espere a versão ser aprovada.
3. Na aba **Actions** do GitHub, abra o workflow **Release**, clique em **Run workflow** e
   informe a versão (ex.: `1.0.2`). Ou, pelo terminal, envie a tag:
   ```bash
   git tag v1.0.2
   git push origin v1.0.2
   ```

O workflow `release.yml` baixa da loja o `.xpi` assinado daquela versão, confere o SHA-256, gera
o zip da versão Chrome e publica os dois na release, com as notas do CHANGELOG. Se a release já
existir, ele atualiza os arquivos e as notas.

### Estrutura

```
manifest.json          Manifest V2 (Firefox): permissões, scripts e popup
src/background.js      Firefox: intercepta playlists, verifica e reescreve os trechos
src/playlist.js        leitura e reescrita da playlist HLS (código compartilhado)
src/content.js/.css    destaque na barra de progresso do player
popup/                 popup com o resumo e os interruptores
_locales/              textos em português (pt_BR) e inglês (en)
chrome/                versão Chrome (Manifest V3): núcleo, gancho no Worker, ponte, service worker, ícones
scripts/build-chrome.mjs  monta dist/chrome a partir dos arquivos compartilhados + chrome/
tests/                 testes automáticos (node --test)
docs/                  imagens do README
```

### Se o destaque parar de aparecer

A Twitch muda o HTML do player de tempos em tempos. O destaque procura `.seekbar-bar` e, como
alternativa, `[data-a-target="player-seekbar"]` (função `findTrack` em `src/content.js`). Se esses
nomes mudarem, a desmutação continua funcionando e só o seletor do destaque precisa ser atualizado.

## Tecnologias

- **WebExtensions API** (Manifest V2), com `webRequest` bloqueante e `filterResponseData`,
  recursos que só o Firefox oferece e que tornam possível reescrever a playlist em tempo real
- **Chrome Manifest V3**, com service worker, content script no *MAIN world* e gancho no `fetch`
  do Web Worker do player, já que o Chrome não deixa extensões alterarem respostas de rede
- **JavaScript** puro, sem frameworks (o build do Chrome é um script de Node sem dependências)
- **HLS** (HTTP Live Streaming), o formato de vídeo usado pela Twitch
- **web-ext** para lint, execução e empacotamento
- **node:test** e **GitHub Actions** para testes e integração contínua

## Licença

[Mozilla Public License 2.0](LICENSE) © 2026 Matheus Henrique Botta Dias Queiroz

Projeto independente, sem relação com a Twitch ou a Amazon.
