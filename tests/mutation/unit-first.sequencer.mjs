/**
 * Du plus rapide au plus lent : tests d'exemple, propriétés, intégration. Avec l'arrêt au
 * premier échec, un mutant tué par un exemple ne démarre aucun conteneur, et ne fait pas
 * tourner sans fin le générateur d'une propriété (aucune description valide, par exemple).
 */
const rank = ({ path }) =>
  path.endsWith('.integration.spec.ts') ? 2 : path.endsWith('.properties.spec.ts') ? 1 : 0;

export default class UnitFirstSequencer {
  sort(tests) {
    return [...tests].sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  }

  shard(tests) {
    return tests;
  }

  allFailedTests(tests) {
    return tests;
  }

  cacheResults() {}
}
