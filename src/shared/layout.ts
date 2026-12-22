// Medidas em pixels lógicos (DIP). O renderer escolhe o tamanho da ilha a cada momento
// (compacta, com atividade, peek, expandida) e informa ao processo principal, que usa
// esses valores para saber se o cursor está sobre ela.
export const LAYOUT = {
  /** Janela transparente fixa, centralizada no topo. Cabe a ilha expandida com sombra e "orelhas". */
  windowWidth: 1200,
  windowHeight: 740,
  /** Raio das curvas côncavas que ligam a ilha à borda da tela, como o notch do Mac. */
  earRadius: 12,
  /** Altura da faixa reservada quando "Reservar espaço no topo" está ligado. */
  barHeight: 34,
  compact: {
    idle: { width: 200, height: 34 },
    activity: { width: 296, height: 34 },
    /** Música com a linha da letra no meio. */
    lyrics: { width: 420, height: 34 },
    peek: { width: 400, height: 58 },
  },
  expanded: { width: 1140, height: 680 },
  /** Abas com pouco conteúdo (música, foco…): mesma largura, menos altura. */
  expandedShort: 470,
  /** Barra de comandos (atalho global). */
  expandedQuick: 250,
  /** Em tela cheia a ilha some; passar o mouse nesta faixa do topo faz ela abrir. */
  fullscreenHotZone: { width: 320, height: 4 },
  /** Intervalo de checagem de tela cheia, em ms. */
  fullscreenPollMs: 800,
  /** Intervalo de checagem do cursor, em ms. */
  pollMs: 30,
} as const;

export type Layout = typeof LAYOUT;

/** Porta local onde a ilha recebe eventos dos hooks do Claude Code. */
export const CLAUDE_PORT = 47823;
