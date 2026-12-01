# VOD Unmuter para Twitch

[![Firefox Add-ons](https://img.shields.io/amo/v/vod-unmuter-for-twitch?label=Firefox%20Add-ons&logo=firefoxbrowser&logoColor=white&color=FF7139)](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)
[![Usuários](https://img.shields.io/amo/users/vod-unmuter-for-twitch?label=usu%C3%A1rios)](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)
![Licença MPL 2.0](https://img.shields.io/badge/licen%C3%A7a-MPL%202.0-blue)

Extensão para Firefox que troca os trechos mutados dos VODs da Twitch pelas versões com o áudio
original, enquanto elas ainda estão nos servidores da Twitch, e destaca na barra de progresso
quais trechos foram recuperados. Funciona no Firefox para computador e para Android.

**[➜ Instalar pela loja do Firefox](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)** · [Read in English](README.en.md)

<p align="center">
  <img src="docs/popup-light.png" alt="Popup da extensão no tema claro" width="340">
  &nbsp;&nbsp;
  <img src="docs/popup-dark.png" alt="Popup da extensão no tema escuro" width="340">
</p>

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

### Pela loja do Firefox (recomendado)

Instale pela página oficial:
**[addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)**

É a versão assinada pela Mozilla: fica instalada de vez e recebe as atualizações
automaticamente. Funciona no Firefox 140 ou mais novo no computador e no Firefox para Android.

Também dá para baixar o mesmo `.xpi` assinado na página de [Releases](../../releases/latest) e
instalar arrastando o arquivo para a janela do Firefox. Nesse caso, as atualizações também
chegam pela loja.

### A partir do código (para desenvolvedores)

O código deste repositório não vem assinado, e o Firefox só instala de vez extensões assinadas
pela Mozilla. Por isso, carregar a partir do código serve só para testar ou modificar a extensão:

1. Baixe ou clone este repositório.
2. No Firefox, abra `about:debugging#/runtime/this-firefox`.
3. Clique em **Carregar extensão temporária…** e escolha o arquivo `manifest.json`.

A instalação temporária some quando o Firefox é fechado. Para uso no dia a dia, instale pela loja.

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

## Desenvolvimento

Requer [Node.js](https://nodejs.org) 20 ou mais novo.

```bash
npm install      # instala o web-ext (ferramenta oficial da Mozilla)
npm test         # roda os testes automáticos
npm run lint     # valida a extensão com as regras da Mozilla
npm start        # abre um Firefox limpo com a extensão carregada
npm run build    # gera o .zip para enviar à loja (pasta web-ext-artifacts/)
```

Os testes usam só o executor nativo do Node (`node:test`). O `background.js` roda num contexto
isolado (`node:vm`) com uma API `browser` falsa e um CDN simulado, o que permite testar a troca
de trechos, o cache das recargas e a rede de segurança sem abrir o navegador.

A cada push, o GitHub Actions roda os testes e o lint automaticamente.

### Publicar uma versão nova

1. Aumente `version` no `manifest.json` (e no `package.json`) e descreva as mudanças no `CHANGELOG.md`.
2. Rode `npm run build` e envie o zip em addons.mozilla.org. Espere a versão ser aprovada.
3. Na aba **Actions** do GitHub, abra o workflow **Release**, clique em **Run workflow** e
   informe a versão (ex.: `1.0.2`). Ou, pelo terminal, envie a tag:
   ```bash
   git tag v1.0.2
   git push origin v1.0.2
   ```

O workflow `release.yml` baixa da loja o `.xpi` assinado daquela versão, confere o SHA-256 e
cria a release no GitHub com o arquivo anexado e as notas do CHANGELOG.

### Estrutura

```
manifest.json          Manifest V2 (Firefox): permissões, scripts e popup
src/background.js      intercepta playlists, verifica e reescreve os trechos
src/playlist.js        leitura e reescrita da playlist HLS (código compartilhado)
src/content.js/.css    destaque na barra de progresso do player
popup/                 popup com o resumo e os interruptores
_locales/              textos em português (pt_BR) e inglês (en)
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
- **JavaScript** puro, sem frameworks nem etapa de build
- **HLS** (HTTP Live Streaming), o formato de vídeo usado pela Twitch
- **web-ext** para lint, execução e empacotamento
- **node:test** e **GitHub Actions** para testes e integração contínua

## Licença

[Mozilla Public License 2.0](LICENSE) © 2026 Matheus Henrique Botta Dias Queiroz

Projeto independente, sem relação com a Twitch ou a Amazon.
