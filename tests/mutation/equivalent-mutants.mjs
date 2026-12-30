/**
 * Mutants équivalents : aucun comportement observable ne change, aucun test ne peut donc les
 * tuer. Chaque entrée désigne une expression précise et justifie pourquoi ; le motif apparaît
 * dans le rapport. N'ajouter ici qu'un mutant dont l'équivalence est démontrée.
 */
const EQUIVALENT_MUTANTS = [
  {
    reason: 'Clé interne des métadonnées : écrite par @Roles et lue par RolesGuard, même constante',
    matches: ({ node, parent }) =>
      node.type === 'StringLiteral' &&
      parent.type === 'VariableDeclarator' &&
      parent.id.name === 'ROLES_KEY',
  },
  {
    reason:
      'En-tête absent : sans ce test, Buffer.from(undefined) lève une erreur, et le catch renvoie null aussi',
    matches: ({ node }) =>
      node.type === 'BinaryExpression' &&
      node.operator === '===' &&
      node.left.name === 'raw' &&
      node.right.name === 'undefined',
  },
  {
    reason: 'Alias SQL : sans lui, PostgreSQL nomme déjà « count » le résultat de COUNT(*)',
    matches: ({ node, parent }) =>
      node.type === 'StringLiteral' &&
      node.value === 'count' &&
      parent.type === 'CallExpression' &&
      parent.callee.property?.name === 'addSelect',
  },
  {
    reason: 'Tri par id : ASC est l’ordre par défaut de SQL',
    matches: ({ node, parent }) =>
      node.type === 'StringLiteral' &&
      node.value === 'ASC' &&
      parent.type === 'ObjectProperty' &&
      parent.key.name === 'id',
  },
];

export const strykerPlugins = [
  {
    kind: 'Ignore',
    name: 'equivalent-mutants',
    value: {
      shouldIgnore: (path) => EQUIVALENT_MUTANTS.find(({ matches }) => matches(path))?.reason,
    },
  },
];
