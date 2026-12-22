// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { centsToInput, MAX_PRICE_CENTS, parseEuros } from './money';

describe('parseEuros', () => {
  it.each([
    ['95', 9_500],
    ['95,5', 9_550],
    ['95,50 €', 9_550],
    ['1 250.05', 125_005],
    ['0', 0],
    ['1000000', MAX_PRICE_CENTS],
  ])('« %s » -> %i centimes', (input, cents) => {
    expect(parseEuros(input)).toBe(cents);
  });

  it.each(['', 'abc', '-5', '1,234', '12.', '1000000,01', '1e3'])('refuse « %s »', (input) => {
    expect(parseEuros(input)).toBeNull();
  });
});

describe('centsToInput', () => {
  it.each([
    [12_000, '120'],
    [9_550, '95,50'],
    [905, '9,05'],
  ])('%i -> « %s »', (cents, text) => {
    expect(centsToInput(cents)).toBe(text);
    expect(parseEuros(text)).toBe(cents);
  });
});
