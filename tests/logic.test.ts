import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canCheckoutDirectly,
  formatDateTime,
  nextFreeNumber,
  parseBoard,
  validateKeyNumber,
  validatePersonName,
} from "../src/lib/logic.ts";

test("deep link ?board= escolhe o quadro, padrão portaria", () => {
  assert.equal(parseBoard("fm"), "fm");
  assert.equal(parseBoard("portaria"), "portaria");
  assert.equal(parseBoard(null), "portaria");
  assert.equal(parseBoard("qualquer"), "portaria");
});

test("azul retira direto, vermelha não", () => {
  assert.equal(canCheckoutDirectly("azul"), true);
  assert.equal(canCheckoutDirectly("vermelha"), false);
});

test("nome da pessoa é validado e normalizado", () => {
  assert.equal(validatePersonName("  Maria   Silva "), "Maria Silva");
  assert.equal(validatePersonName(""), null);
  assert.equal(validatePersonName("A"), null);
  assert.equal(validatePersonName("x".repeat(81)), null);
});

test("número da chave é inteiro positivo", () => {
  assert.equal(validateKeyNumber("7"), 7);
  assert.equal(validateKeyNumber("0"), null);
  assert.equal(validateKeyNumber("-3"), null);
  assert.equal(validateKeyNumber("2.5"), null);
  assert.equal(validateKeyNumber("abc"), null);
});

test("próximo número livre preenche buracos", () => {
  assert.equal(nextFreeNumber([]), 1);
  assert.equal(nextFreeNumber([1, 2, 4]), 3);
  assert.equal(nextFreeNumber([2, 3]), 1);
});

test("data/hora exibida em America/Sao_Paulo", () => {
  // 12:00 UTC = 09:00 em São Paulo (UTC-3)
  assert.match(formatDateTime("2026-12-29T12:00:00Z"), /29\/12\/2026 às 09:00/);
  assert.equal(formatDateTime(null), "—");
});
