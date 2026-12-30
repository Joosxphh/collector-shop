import StrykerNodeEnvironment from '@stryker-mutator/jest-runner/jest-env/node';

/** Mutant (variable posée par Stryker) dont un test a déjà échoué : il est tué. */
let killedMutant;

/**
 * Arrête l'exécution d'un mutant à son premier test échoué, dans ce fichier et les suivants ;
 * Stryker n'en a pas besoin de plus, et Jest ne le propose pas par l'API que Stryker utilise.
 *
 * Sans cela, chaque test d'intégration restant attend son propre échec : le mutant finit par
 * dépasser le délai, Stryker tue le processus et ses conteneurs restent orphelins.
 */
export default class FailFastEnvironment extends StrykerNodeEnvironment {
  constructor(config, context) {
    super(config, context);
    const inner = this.handleTestEvent;
    this.handleTestEvent = async (event, state) => {
      await inner(event, state);
      const mutant = process.env.__STRYKER_ACTIVE_MUTANT__;
      if (mutant === undefined) {
        return; // exécution initiale, sans mutant : tous les tests comptent
      }
      if (event.name === 'test_done' && event.test.errors.length > 0) {
        killedMutant = mutant;
      }
      if (killedMutant === mutant) {
        if (event.name === 'run_start') {
          state.rootDescribeBlock.mode = 'skip'; // ni conteneur, ni test
          skipAll(state.rootDescribeBlock);
        } else if (event.name === 'test_start') {
          event.test.mode = 'skip';
        }
      }
    };
  }
}

function skipAll(block) {
  for (const child of block.children) {
    child.mode = 'skip';
    if (child.type === 'describeBlock') {
      skipAll(child);
    }
  }
}
