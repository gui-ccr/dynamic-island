# Orla

Uma ilha no estilo do notch do Mac para Windows. Feita com **Tauri 2 (Rust)** e uma interface em HTML/CSS/TypeScript. Fica colada no topo da tela, abre ao passar o mouse e mora na bandeja do Windows.

## Como rodar e gerar o instalador

### Pré-requisitos (uma vez só)

1. **Node.js** 20 ou mais novo.
2. **Rust**: `winget install Rustlang.Rustup`
3. **Visual Studio Build Tools** com "Desenvolvimento para desktop com C++":
   `winget install Microsoft.VisualStudio.2022.BuildTools --override "--passive --add Microsoft.VisualStudio.Workload.VCTools --add Microsoft.VisualStudio.Component.Windows11SDK.22621"`
4. O **WebView2** já vem no Windows 10/11.

### Comandos

```bash
npm install        # dependências da interface
npm run dev        # abre o app em modo desenvolvimento (recompila o Rust quando muda)
npm run dist       # gera o instalador simples (NSIS)
npm run instalador # gera o instalador com o visual da ilha
npm run typecheck  # confere os tipos da interface
```

O instalador com o visual da ilha fica em `src-tauri/target/release/bundle/instalador/Instalar Orla <versão>.exe`. É um arquivo só: deixa escolher cor, atalho e início com o Windows, e numa atualização já vem com as opções atuais. Por dentro ele roda o NSIS (`bundle/nsis`), que também funciona sozinho. Para testar sem mexer no app instalado, `npm run instalador -- --teste` gera uma cópia separada. Para atualizar, rode o instalador da versão nova por cima.

Para fechar o app: ícone na bandeja → **Sair**.

## O que ela faz

| Aba | O que mostra |
| --- | --- |
| Música | Qualquer app (Spotify, YouTube no navegador, VLC…): capa, progresso em onda, controles. Spotify: próxima da fila e playlist. **Letra** sincronizada |
| Notificações | Notificações do Windows (WhatsApp, Discord…). Clique para ler inteira |
| Claude | Sessões do Claude Code abertas no PC, com mascote por sessão. Clique para ler a conversa e responder num card ao lado. **+ Nova sessão** abre o Claude numa pasta |
| Agenda | Hoje e amanhã pelo link iCal, botão "Entrar" para Meet/Teams/Zoom e aviso 5 min antes |
| GitHub | PRs esperando sua revisão e o CI dos seus PRs |
| Área de transferência | Últimos textos e imagens copiados |
| Notas | Grupos com cores; notas com cor, fixar, mover e excluir |
| Arquivos | Prateleira (arraste arquivos para a ilha) e downloads em andamento |
| Timer | Presets ou tempo livre, contagem na ilha fechada |
| Dispositivos | Bateria do PC e dos fones Bluetooth; quem está usando o microfone/câmera |
| WhatsApp | O WhatsApp Web dentro da ilha. Depois do primeiro uso ele carrega em segundo plano, e as mensagens viram avisos na ilha. Fora da tela ele economiza memória e, depois de 30 minutos sem abrir a aba, fecha: os avisos dele voltam quando você abrir de novo |
| Jira | Suas tarefas, quadro com arrastar e equipe, com filtros |
| Contas | Contas a pagar com lembrete |
| Relógio | Hora, data e mensagens do dia |
| Configurações | Tudo abaixo, separado por seções |

### Destaques

- **Atalho global** (padrão `Ctrl+Shift+Espaço`): abre a ilha com uma barra de comandos: `timer 25`, `foco`, `claude <pedido>`, nome de uma aba, ou qualquer texto para virar nota.
- **Letra da música** em 3 lugares, cada um opcional: uma linha na ilha fechada, na ilha aberta, e num **card redimensionável**.
- **Microfone e câmera em uso**: bolinhas laranja/verde na ilha, como no iPhone.
- **Modo foco**: sem prévias nem som (bandeja, botão da lua ou configurações).
- **Tela cheia**: com vídeo/jogo em tela cheia a ilha some; passe o mouse no topo para abrir.
- **Vários monitores**: escolha a tela da ilha ou "seguir o mouse".
- **Modos**: Pessoal, Trabalho e os que você criar. Cada um guarda abas, cores, fundos, Início e anel do mouse. Troque no botão ao lado da lua ou pela ação "Trocar de modo"; crie e edite em Aparência.
- **Personalizar**: tamanho, distância do topo, ordem e visibilidade das abas.

### Agentes do Claude Code

Sessões abertas aparecem sozinhas. Para ver as respostas e **responder pela ilha**, conecte: Configurações → Claude → Conectar (faz backup do `~/.claude/settings.json` antes). O próprio executável do app é o hook (`--claude-hook`), sem depender do Node. A ilha espera sua resposta por até 10 minutos (configurável); depois a pergunta volta para o terminal. Essa espera não prende o terminal: quando o Claude termina, o hook de Stop fica em segundo plano (`asyncRewake`) e só acorda o Claude se você responder pela ilha.

### Spotify: fila e playlist

1. Crie um app em https://developer.spotify.com/dashboard
2. Em Redirect URIs, adicione `http://127.0.0.1:47824/callback`
3. Marque "Web API", salve e cole o Client ID em Configurações → Música → Conectar

### Agenda e GitHub

- **Agenda**: cole o link secreto iCal na aba Agenda (Google Agenda: Configurações → sua agenda → "Endereço secreto no formato iCal").
- **GitHub**: token pessoal (classic) com escopo `repo`, colado na aba GitHub.

## Privacidade

- Tokens (Spotify, GitHub) e o link da agenda ficam criptografados com a sua conta do Windows (DPAPI).
- Área de transferência: só em memória; conteúdo marcado por gerenciadores de senha é ignorado.
- A letra é buscada no **LRCLIB** (lrclib.net): só o título, artista, álbum e duração da música são enviados. Dá para desligar em Configurações → Música.

## Estrutura

| Caminho | Função |
| --- | --- |
| `src-tauri/src/lib.rs` | Início do app: plugins, bandeja, atalho, módulos |
| `src-tauri/src/island.rs` | Janela, hover pelo cursor, tela cheia, monitor, AppBar |
| `src-tauri/src/media.rs`, `lyrics.rs`, `spotify.rs` | Mídia (SMTC do Windows), letra (LRCLIB), Web API do Spotify |
| `src-tauri/src/claude.rs` | Agentes do Claude: servidor local, hooks, detecção, histórico, sessão nova |
| `src-tauri/src/notifications.rs`, `devices.rs`, `privacy.rs` | Notificações, Bluetooth, microfone/câmera |
| `src-tauri/src/clipboard.rs`, `shelf.rs`, `downloads.rs`, `notes.rs` | Área de transferência, prateleira, downloads, notas |
| `src-tauri/src/integrations.rs`, `secrets.rs` | Agenda (iCal), GitHub, segredos criptografados |
| `src/renderer/` | Interface (ilha, card do Claude, card da letra) |
| `src/shared/` | Tipos, medidas e leitura do iCal |

Desenvolvimento: `DYNAMIC_ISLAND_TABS=media,notes npm run dev` abre a ilha e passa pelas abas (só na build de desenvolvimento).
