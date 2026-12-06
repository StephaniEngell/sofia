# Auditoria de latência da voz da Sofia

## Caminho crítico

```mermaid
flowchart LR
    A["Microfone e MediaRecorder"] --> B["Fim da fala ou toque no botão"]
    B --> C["Decodificação, filtro e PCM 16 kHz"]
    C --> D["POST /api/transcribe"]
    D --> E["Whisper no Windows"]
    D --> F["Leitura e revalidação do vault"]
    E --> G["Mensagem pela WebSocket"]
    G --> H["Histórico, intenção e contexto Obsidian"]
    F --> H
    H --> I["Codex ou ação local"]
    I --> J["Resposta validada ao chat"]
    J --> K["POST /api/speak"]
    K --> L["ElevenLabs V3 ou Supertonic"]
    L --> M["Quadros WAV por HTTP progressivo"]
    M --> N["Decodificação e reprodução no Web Audio"]
```

| Etapa | Implementação e dependências | Resultado da auditoria |
|---|---|---|
| Captura e endpointing | React, TypeScript, MediaRecorder, analisador Web Audio | A detecção de pausa observa quadros a cada 65 ms e encerra após 1,3 s sem fala detectada. O toque também encerra a gravação. A janela de silêncio precisa tolerar pausas dentro da frase. |
| Preparação e envio | Web Audio, PCM WAV mono a 16 kHz, HTTP | A decodificação já reamostra para 16 kHz. O segundo contexto de áudio agora só é usado para converter áudio multicanal em mono. O módulo de transcrição começa a carregar durante a gravação. [Taxa de amostragem de decodeAudioData](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData) |
| Transcrição | Whisper.cpp 1.8.6, Whisper Base multilíngue Q5_1, processo nativo local | O encoder consumiu mais tempo que o carregamento do modelo. O instalador usa OpenBLAS e a execução usa até seis threads. O modelo, a janela completa, a língua e os parâmetros de decodificação foram preservados. [Binários oficiais do Whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.8.6) |
| Memória | Obsidian em Markdown, leitura com Node.js, busca lexical | O servidor verifica o vault enquanto o Whisper transcreve. Metadados de arquivo invalidam o cache e cada nota inalterada reutiliza seus termos indexados. A leitura usa concorrência limitada. O perfil, catálogo e trechos continuam disponíveis ao modelo. |
| Contexto e histórico | Até 16 mensagens para o modelo, até 100 por chat, `sofia.json` gravado por troca atômica de arquivo | O armazenamento é um arquivo JSON local. Os tempos medem serialização e gravação de cada turno. O processamento de notas diretas e instalações não aguarda a construção do contexto para o modelo. |
| Modelo e ferramentas | Codex CLI 0.174.0, JSONL, execução efêmera, sandbox; Obsidian e WinGet | Inicialização, primeiro item visível e saída do processo são medidos separadamente. Ações exigem confirmação da aplicação antes de narrar resultados. Catálogo de projetos e memória são carregados em paralelo. Notificações são disparadas de forma assíncrona. |
| Voz e transporte | ElevenLabs `eleven_v3` por HTTPS ou Supertonic 3 F2 por ONNX em worker | O WebSocket do chat é reutilizado. O HTTP envia quadros progressivos e a interface começa a tocar enquanto recebe o restante. O cliente usa Web Audio e inclui a alternativa com elemento de áudio. O servidor mede espera na fila local e TTFB do provedor. |
| Acesso móvel | Web responsiva, pareamento HTTPS, Cloudflare Tunnel, cookies, Web Push | O caminho de telefone físico inclui o túnel e a rede do aparelho. O navegador emulado do benchmark usa loopback e mede o custo da aplicação e dos provedores nesse cenário. |

## Instrumentação

Cada gravação cria um UUID. O identificador segue no HTTP de transcrição, no pedido WebSocket e no HTTP de síntese. Cliente e servidor medem intervalos locais com `performance.now()`. As estimativas de transporte usam a diferença entre **durações** observadas pelos dois lados e incluem escalonamento, serialização e rede, sem sincronizar relógios. A estimativa de saída do Web Audio usa as latências disponíveis no navegador.

`GET /api/performance` está disponível à sessão proprietária da Sofia no PC. A resposta agrega até 512 rastros em memória e mostra P50, P95, P99, quantidade de observações e os 12 rastros mais recentes. As métricas incluem endpointing, abertura do microfone, preparação do áudio, Whisper, memória, arquivo de chats, execução de ferramentas, fila da voz local, início do processo Codex, primeiro item visível, tokens de entrada e cache observados, TTFB, início da reprodução e latência de ponta a ponta. O resumo também mostra tempo de inicialização do servidor, RSS e utilização do event loop ao longo da instância. Os rastros contêm tempos, contagens e UUIDs.

O campo `llm_first_visible_item_ms` mede o recebimento do primeiro item de mensagem do Codex CLI. O primeiro token foi medido em um protótipo do App Server, onde existe o evento `item/agentMessage/delta`. O probe em uma pergunta curta mediu 2,35 s para o primeiro delta e 2,84 s até o fim da resposta, contados do envio do turno. A latência de ponta a ponta publicada aqui vai da conclusão da gravação ao início de áudio no navegador. O endpointing e a latência reportada pela saída física são métricas separadas. [Protocolo do Codex App Server](https://learn.chatgpt.com/docs/app-server)

No console do aplicativo Electron, a sessão proprietária pode consultar os agregados.

```js
await fetch('/api/performance').then((response) => response.json())
```

## O que os experimentos mostraram

- **Whisper.** Reduzir a janela do encoder funcionou para a amostra inicial e mudou palavras em frases de teste, inclusive em um pedido de salvar nota. O OpenBLAS acelerou a janela completa. Em um clipe de 5,1 s, dois controles em CPU com quatro threads levaram 1,30–1,42 s, e duas execuções OpenBLAS com seis threads levaram 0,73–0,77 s. Os textos dos cinco clipes sintéticos avaliados permaneceram iguais aos da versão CPU original com a janela completa.
- **GPU.** A variante CUDA 11.8 do lançamento depende de uma DLL cuBLAS ausente no PC. CUDA 12.4 trouxe as bibliotecas e reduziu o encoder da RTX 3050, mas as primeiras tentativas incluíram dois timeouts de 15 s e uma execução de 2,92 s. As execuções aquecidas ficaram entre 0,77 e 1,02 s. OpenBLAS entregou um caminho mais previsível por mensagem com um pacote menor. Um motor CUDA residente é um experimento separado da aceleração por processo.
- **Codex.** No teste de três perguntas com memória fictícia, as medianas foram 3,27 s para a configuração atual, 3,30 s para GPT‑6 Luna e 3,77 s para GPT‑5.6 Luna. Como não houve melhora consistente, a integração manteve o modelo atual. O probe de App Server confirmou deltas, mas a configuração efetiva incluía um servidor MCP do perfil do usuário. A integração atual usa `codex exec --ignore-user-config --ignore-rules` para manter as permissões e integrações controladas pela Sofia. [Controles do modo não interativo](https://learn.chatgpt.com/docs/non-interactive-mode)
- **Conexões e cache.** O chat mantém WebSocket, o Node reutiliza conexões HTTP compatíveis pelo pool do `fetch` e o ElevenLabs devolve áudio ao longo do mesmo POST. O Codex já apresentou reutilização de tokens de entrada e os rastros agora registram essa medida. O armazenamento de chats foi mantido no arquivo JSON com medição da gravação. O cache da voz para repetir a última resposta continua no cliente.

## Viabilidade de streaming

| Segmento | Estado e dependência técnica |
|---|---|
| Microfone durante a fala | A gravação termina antes de enviar o WAV. Envio de PCM durante a captura exige um produtor contínuo, controle de fluxo, limpeza de gravações canceladas e testes dos navegadores móveis. Às taxas e tamanhos atuais, o transporte medido em loopback foi menor que a inferência. |
| Whisper durante a fala | A integração atual processa uma gravação completa por vez. O servidor HTTP oficial recebe WAV por requisição. Um reconhecedor incremental precisa revisar hipóteses e preservar o fim da frase antes de disparar ações. [Servidor de inferência do Whisper.cpp](https://github.com/ggml-org/whisper.cpp/blob/v1.8.6/examples/server/README.md) |
| Texto enquanto o Codex gera | O App Server expõe deltas e fases de mensagem. Para enviar frases cedo, a Sofia precisa preservar o isolamento do CLI, encaminhar apenas a resposta final aos alto-falantes e cancelar áudio parcial na troca de chat. Planos de ferramenta precisam terminar a validação antes da narração. |
| Síntese e áudio progressivo | O caminho HTTP atual já toca a resposta antes de a síntese terminar. Supertonic separa a resposta por frases. O WebSocket Text to Speech comum do ElevenLabs não aceita o V3. O Text to Dialogue WebSocket é a opção do fornecedor para testar o mesmo modelo com linhas incrementais. [WebSocket de diálogo do ElevenLabs](https://elevenlabs.io/docs/eleven-api/guides/how-to/websockets/realtime-tdd) |
| Integridade e ordem | A resposta HTTP entrega NDJSON em ordem. Web Audio agenda cada quadro após o anterior. A recuperação usa a voz local ou repete antes de o áudio começar, com replay explícito quando já houve saída parcial. |

## Benchmark reproduzível

O benchmark usa a interface completa em Chromium com um celular emulado, microfone virtual com a mesma gravação de 2,85 s e um vault sintético com 16 notas. Usa o Whisper local, a sessão autenticada do Codex e a voz configurada no Windows. A execução remota utiliza créditos do ElevenLabs. O modo de voz local usa `SOFIA_BENCH_VOICE=local`. O script recarrega a interface entre os pedidos para retirar o replay em cache da medição.

```powershell
npm.cmd ci
npx.cmd playwright install chromium --only-shell
$env:SOFIA_BENCH_SAMPLES = '10'
npm.cmd run bench:voice
```

Para testar outro pacote de transcrição, `SOFIA_BENCH_SPEECH_DIR` aponta para a pasta com o modelo e `runtime/Release`. Cada amostra imprime os tempos correlacionados e a última linha imprime o resumo. Os percentis usam o posto mais próximo. Com menos de 20 amostras o P95 usa a última observação e com menos de 100 o P99 também, de modo que as caudas dessas rodadas são descritivas.

### Resultado medido em 6 de dezembro de 2026

As duas rodadas usaram o Windows com Intel Core i5‑11400H, 16 GB de RAM e RTX 3050 Laptop. A linha de base usou oito pedidos com a Sofia 0.1.11. A candidata usou dez pedidos com a 0.1.12 e recarregou a interface entre pedidos para assegurar nova síntese. Os valores estão em segundos. A linha de base observou o primeiro quadro agendado e a candidata observou o início pelo relógio do Web Audio. O tempo de tocar para concluir a gravação é o início comum da medição.

| Etapa | Antes P50 | Antes P95 | Antes P99 | Depois P50 | Depois P95 | Depois P99 |
|---|---:|---:|---:|---:|---:|---:|
| Da conclusão da gravação ao início do áudio | 5,95 | 10,92 | 10,92 | 4,96 | 6,71 | 6,71 |
| Transcrição no servidor | 1,47 | 1,89 | 1,89 | 0,96 | 1,59 | 1,59 |
| Execução completa do Codex | 3,41 | 8,52 | 8,52 | 3,20 | 3,69 | 3,69 |
| TTFB do ElevenLabs | 0,60 | 0,76 | 0,76 | 0,54 | 1,60 | 1,60 |
| TTFB da síntese no navegador | 0,62 | 0,80 | 0,80 | 0,56 | 1,61 | 1,61 |

O P50 de ponta a ponta caiu **0,99 s (17%)** e o P50 da transcrição caiu **0,51 s (35%)**. O Codex continuou como a maior etapa e o tempo externo variou entre rodadas. A abertura do processo e inicialização do CLI totalizaram cerca de 303 ms no P50 da candidata, e o primeiro item de texto chegou em 2,85 s. O warmup local, o caminho de falha do provedor e redes móveis reais têm distribuições próprias.

Na candidata, o P50 da leitura dos arquivos do vault sintético foi de 12,31 ms, a busca levou 0,38 ms e o total de gravação do histórico por interação levou 3,74 ms. A estimativa do custo de transporte e despacho do pedido de transcrição em loopback foi de 15,49 ms. O navegador mediu 74,2 ms do primeiro quadro recebido ao início do Web Audio e estimou 67 ms para o dispositivo de saída. O servidor iniciou em 12,56 ms. O benchmark encerrou com cerca de 584 MiB de RSS no processo Electron de teste. A medida de 51,5 ms de endpointing veio do último quadro classificado como fala até o toque manual, e a detecção automática tem outro tempo.

Em oito comparações alternadas no vault local de 32 notas, o contexto retornado foi idêntico. O P50 de recuperação caiu de 91,25 ms para 29,98 ms. A comparação mediu a busca inteiramente no PC, sem enviar as notas ao modelo.

### Seguimento do teste da Stephani

A Stephani mediu cerca de seis segundos até a primeira palavra em uma conversa no Windows. A medição dessa interação estava na memória da sessão e o painel 0.1.12 não oferecia acesso a ela. Seis execuções controladas do mesmo Codex CLI mostraram 293 a 346 ms entre `turn.completed` e a saída do processo. A 0.1.13 começa o fluxo de voz no evento terminal para conversas comuns. As execuções que planejam ou realizam ações continuam aguardando o encerramento do processo.

O painel **Voz da Sofia → Tempo da última resposta** apresenta a decomposição da fala mais recente da sessão. `llm_reply_ready_ms` mede o tempo entre iniciar o Codex e disponibilizar o texto concluído ao servidor. `codex_shutdown_ms` mede o intervalo entre o evento terminal e a saída do processo. O tempo do painel começa na conclusão da gravação e termina no início da reprodução medido pelo navegador.

Em três interações com os provedores reais após a mudança, o primeiro áudio chegou em 5,21 s, 6,70 s e 4,66 s. O Codex já tinha disponibilizado a resposta 312 a 344 ms antes de fechar o processo em cada medição. No caso de 6,70 s, a transcrição no servidor levou 1,58 s, o Codex entregou a resposta em 4,43 s e o primeiro trecho sintetizado chegou ao navegador em 0,53 s após o pedido de voz.
