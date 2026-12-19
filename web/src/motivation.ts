const PHRASES = [
  'Cada real guardado hoje é uma escolha sua lá na frente.',
  'Controlar o dinheiro é cuidar da sua tranquilidade.',
  'Pequenos valores, todo mês, viram grandes conquistas.',
  'Quem acompanha os números não leva susto no fim do mês.',
  'Você não precisa ser perfeita, só constante.',
  'Sua meta não é longe: é um aporte de cada vez.',
  'Saber para onde o dinheiro vai já é metade do caminho.',
  'Hoje é um bom dia para dar mais um passo.',
  'Organização financeira é liberdade disfarçada de planilha.',
  'O que você registra, você controla.',
  'Disciplina de hoje, folga de amanhã.',
  'Quem planeja, escolhe. Quem não planeja, reage.',
  'Todo grande patrimônio começou com um primeiro aporte.',
  'Gastar com consciência também é prazer.',
  'Você já está fazendo mais do que a maioria: está acompanhando.',
  'Não é sobre ter mais, é sobre sobrar mais.',
  'Um mês de cada vez, uma meta de cada vez.',
  'Dinheiro com destino rende mais paz.',
  'Seu eu do futuro agradece cada aporte de agora.',
  'Constância vence pressa.',
];

/** Uma frase por dia (a mesma o dia todo), girando pela lista. */
export function phraseOfTheDay(now = new Date()): string {
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
  return PHRASES[day % PHRASES.length]!;
}
