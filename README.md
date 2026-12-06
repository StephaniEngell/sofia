# Sofia

A Sofia é uma assistente pessoal para Windows com a mesma conversa no PC e no
celular. O motor usa o Codex CLI autenticado na sua conta do ChatGPT.

Conversas e ideias, inclusive ideias para aplicativos, usam `gpt-6-luna` com
raciocínio médio. Quando você pede um plano de desenvolvimento, discute um bug
ou revisa um projeto, a Sofia usa `gpt-6.2-sol` no ultra. A seleção usa regras
locais sobre a mensagem e o assunto do chat. Você pode continuar um tema ou
mudar de assunto pelo PC ou pelo celular. O modelo consultado e o nível de
raciocínio aparecem junto à resposta.

## Windows

A versão instalada da Sofia abre automaticamente quando você entra no Windows. Você também pode
abri-la pelo menu Iniciar ou pela área de trabalho. Use o chat ou o botão do
microfone. O botão **Testar nova voz** reproduz uma amostra em português do
Brasil. Use o botão de áudio ao lado do título **Conversa** para ligar ou
desligar a leitura automática das respostas a mensagens digitadas. Mensagens
enviadas pelo microfone recebem resposta falada. A síntese roda no PC e o
primeiro uso em uma nova instalação pode baixar cerca de 400 MB.

A voz local usa o preset feminino `F2` da [versão ONNX do Supertonic 3](https://huggingface.co/supertone-oss-archive/supertonic-3).
O ElevenLabs é opcional e pode ser ativado em **Voz da Sofia** no aplicativo.

O microfone do PC ou do celular captura o áudio. A transcrição roda no PC
com o Whisper Base, incluído no instalador do Windows. Se a sessão do Codex
expirar, abra o terminal e execute `codex login`.

Fechar a janela mantém a Sofia na bandeja para atender o celular. Para encerrar
o serviço, use **Sair da Sofia** no ícone da bandeja.

## Memória no Obsidian

O servidor da Sofia no PC lê o vault configurado para responder no computador
e no celular. A nota de perfil acompanha cada pergunta. O catálogo de notas e
os trechos Markdown relevantes dão contexto ao Codex. As edições salvas no
Obsidian entram na pergunta seguinte. Quando você pede uma alteração, a Sofia
pode atualizar o apelido na nota de perfil, acrescentar conteúdo ou fazer
edições pontuais em notas do vault.

O arquivo `memory.json` fica na pasta de dados da Sofia, em
`%APPDATA%\Sofia` no Windows. Informe o caminho absoluto do vault e o caminho
da nota de perfil relativo ao vault. Para excluir uma nota da memória, use
`sofia: false` no frontmatter.

```json
{
  "vault": "C:/caminho/para/o/vault",
  "profile": "2 - Áreas/Perfil.md"
}
```

## Celular

1. No Windows, abra **Conectar celular** no rodapé e selecione **Gerar link seguro**.
2. Escaneie o QR ou abra o link no celular em até dez minutos. Cada link pareia
   um aparelho.
3. Adicione a Sofia à tela de início. No iPhone com iOS 16.4 ou mais recente,
   abra no Safari e escolha **Compartilhar → Adicionar à Tela de Início**.
4. Abra a Sofia pelo atalho, expanda **Notificações**, ative a permissão e
   selecione **Enviar teste**.

O pareamento usa um túnel HTTPS da Cloudflare iniciado sob demanda, e o PC
precisa estar ligado com a Sofia em execução. O endereço do túnel de teste
muda quando ele é reiniciado. Gere outro QR, atualize o atalho e reative as
notificações quando o endereço mudar. Se você já tem um domínio HTTPS e um
proxy privado, defina `SOFIA_PUBLIC_ORIGIN` para o domínio e direcione-o para
`http://127.0.0.1:47177` neste PC.

## Desenvolvimento

Com Node.js, npm e Codex CLI instalados, entre na sua conta com `codex login`
e execute no PowerShell.

```powershell
npm.cmd ci
npm.cmd start
```

`npm.cmd run dist` prepara o transcritor e gera
`release/sofia-windows/Sofia-Instalador.exe`. Use o instalador para testar a
versão com microfone e abertura automática no Windows.
Os testes rodam com `npm.cmd test`.

### Teste de voz no navegador

Baixe o Chromium de teste uma vez e rode o cenário E2E no PowerShell.

```powershell
npx.cmd playwright install chromium --only-shell
npm.cmd run test:e2e
```

O Playwright emula um celular e grava duas mensagens com um microfone virtual.
O teste usa a interface, o servidor e a reprodução de áudio da Sofia. Ele simula
o Whisper, o Codex e o ElevenLabs, incluindo uma falha temporária na segunda
resposta. A execução usa uma sessão local de teste e dispensa contas externas.

Para medir a latência com o Whisper, o Codex e a voz configurada no PC, rode
`npm.cmd run bench:voice`. O relatório descreve as métricas, o caminho crítico
e as condições da comparação. [Auditoria de performance da voz](docs/voice-performance.md)

No aplicativo Windows, abra **Voz da Sofia → Tempo da última resposta** para
consultar os tempos medidos desde o término da gravação da última resposta falada.

A aparência parte do painel do [projeto JARVIS](https://github.com/adewaskar/jarvis).
A textura do rosto vem da referência em alta resolução fornecida para a Sofia.
`public/sofia-avatar-frontal.glb` usa a profundidade estimada da referência
em uma malha com controles para piscar e mover a boca durante a fala. A cabeça
fica voltada para a câmera e o verso da malha é aproximado.
O projeto preserva a licença MIT.
