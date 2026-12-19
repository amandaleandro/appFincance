import { describe, expect, it } from 'vitest';
import { mentionsHolder, suggestCategory } from '../src/lib/categorize.js';

describe('categoria por descrição', () => {
  it('reconhece palavras claras do extrato do Mercado Pago', () => {
    expect(suggestCategory('Pagamento com Pix SUPERMERCADOS BH COMERCIO DE ALIMENTOS SA', 'expense')).toEqual(['Alimentação', 'Mercado']);
    expect(suggestCategory('Pagamento com Pix DROGARIA ARAUJO S A', 'expense')).toEqual(['Saúde', 'Farmácia']);
    expect(suggestCategory('Pagamento com Pix AUTO POSTO M21 COMBUSTIVEIS LTDA', 'expense')).toEqual(['Transporte', 'Combustível']);
    expect(suggestCategory('Pagamento com Pix RF COMBUSTIVEIS LTDA', 'expense')).toEqual(['Transporte', 'Combustível']);
    expect(suggestCategory('Pagamento de assinatura Meli+', 'expense')).toEqual(['Lazer', 'Assinaturas']);
    expect(suggestCategory('Pagamento com Pix TIM S A', 'expense')).toEqual(['Moradia', 'Contas da casa']);
    expect(suggestCategory('Pagamento com Pix FLEX BAR LTDA', 'expense')).toEqual(['Alimentação', 'Restaurantes e delivery']);
    expect(suggestCategory('Rendimentos', 'income')).toEqual(['Outras receitas', 'Rendimentos']);
  });

  it('não chuta: Pix para pessoa, Mercado Livre e tipo errado ficam sem categoria', () => {
    expect(suggestCategory('Pix enviado Lucas de Lima Malveira', 'expense')).toBeNull();
    expect(suggestCategory('Pagamento Mercado Livre', 'expense')).toBeNull();
    expect(suggestCategory('Pagamento Carrefour pcu', 'expense')).toBeNull();
    expect(suggestCategory('Rendimentos', 'expense')).toBeNull();
    expect(suggestCategory('Pix recebido SUPERMERCADO X', 'income')).toBeNull();
  });

  it('nome do titular: exige nome e sobrenome, sem se importar com acento ou caixa', () => {
    expect(mentionsHolder('Pix enviado Amanda Leandro Soares do Carmo', ['Amanda Leandro Soares Do Carmo'])).toBe(true);
    expect(mentionsHolder('Pix recebido JOSÉ DA SILVA', ['Jose da Silva'])).toBe(true);
    expect(mentionsHolder('Pix enviado Amanda Silva', ['Amanda'])).toBe(false);
    expect(mentionsHolder('Pix enviado Outra Pessoa', ['Amanda Leandro'])).toBe(false);
  });
});
