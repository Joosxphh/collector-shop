import fc from 'fast-check';

/**
 * Graine fixe des tests de propriétés, chargée seulement par les tests de mutation
 * (stryker.config.mjs) : le score est reproductible d'une nuit à l'autre. Ailleurs, la graine
 * reste aléatoire (docs/tests/proprietes.md). Pas de réduction des contre-exemples : un échec
 * suffit à tuer le mutant.
 */
fc.configureGlobal({ seed: 20_261_230, endOnFailure: true });
