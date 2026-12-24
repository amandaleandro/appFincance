import { describe, expect, it } from 'vitest';
import { parseAmount, parseMessage } from '../src/lib/telegram-parse.js';

const TODAY = '2026-12-24';
const entry = (t: string) => parseMessage(t, TODAY) as Extract<ReturnType<typeof parseMessage>, { type: 'entry' }>;

describe('valores', () => {
  it.each([
    ['35', 3500],
    ['35,90', 3590],
    ['35.90', 3590],
    ['1.200,50', 120050],
    ['1.200', 120000],
    ['R$ 12', 1200],
    ['r$12,5', 1250],
  ])('%s', (t, cents) => expect(parseAmount(t)?.cents).toBe(cents));
  it('sem número ou zero não vale', () => {
    expect(parseAmount('mercado')).toBeNull();
    expect(parseAmount('0')).toBeNull();
  });
});

describe('mensagens', () => {
  it('gasto com verbo', () => {
    expect(entry('gastei 35,90 no mercado')).toMatchObject({ sign: -1, cents: 3590, description: 'Mercado', occurredOn: TODAY });
  });
  it('ganho', () => {
    expect(entry('recebi 250 aula da Marina')).toMatchObject({ sign: 1, cents: 25000, description: 'Aula da marina' });
  });
  it('sem verbo conta como gasto; com + conta como ganho', () => {
    expect(entry('12 padaria')).toMatchObject({ sign: -1, cents: 1200, description: 'Padaria' });
    expect(entry('+250 aula')).toMatchObject({ sign: 1, cents: 25000 });
    expect(entry('-40 uber')).toMatchObject({ sign: -1, cents: 4000 });
  });
  it('ontem e anteontem', () => {
    expect(entry('paguei 40 uber ontem').occurredOn).toBe('2026-12-23');
    expect(entry('paguei 40 uber anteontem').occurredOn).toBe('2026-12-22');
  });
  it('acentos e maiúsculas', () => {
    expect(entry('Gastei R$ 8 CAFÉ')).toMatchObject({ sign: -1, cents: 800, description: 'Cafe' });
  });
  it('comandos', () => {
    expect(parseMessage('saldo', TODAY).type).toBe('balance');
    expect(parseMessage('Resumo', TODAY).type).toBe('summary');
    expect(parseMessage('desfazer', TODAY).type).toBe('undo');
    expect(parseMessage('/start', TODAY).type).toBe('help');
    expect(parseMessage('ajuda', TODAY).type).toBe('help');
  });
  it('código de conexão', () => {
    expect(parseMessage('/start ABCD2345', TODAY)).toMatchObject({ type: 'link', code: 'ABCD2345' });
    expect(parseMessage('abcd2345', TODAY)).toMatchObject({ type: 'link', code: 'ABCD2345', bare: true });
  });
  it('um valor com 8 dígitos não é código', () => {
    expect(parseMessage('23456789', TODAY).type).toBe('entry');
  });
  it('sem valor não entende', () => {
    expect(parseMessage('bom dia, tudo bem?', TODAY).type).toBe('unknown');
  });
});
