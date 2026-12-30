/**
 * Application web en plusieurs processus sur un même port, pour le test de charge :
 *   node e2e/web-replicas.cjs <nombre> <port>
 * Le cluster en fait tourner de 2 à 5 (HPA) ; un seul processus Next.js sature sur 100
 * utilisateurs et fausserait la mesure.
 */
const cluster = require('node:cluster');

const [replicas, port] = process.argv.slice(2);
cluster.setupPrimary({
  exec: require.resolve('next/dist/bin/next'),
  args: ['start', '--port', port],
});
for (let n = 0; n < Number(replicas); n++) {
  cluster.fork();
}
// Un processus perdu fausserait aussi la mesure : tout s'arrête, et le test échoue.
cluster.on('exit', () => process.exit(1));
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    Object.values(cluster.workers).forEach((worker) => worker.kill());
    process.exit(0);
  });
}
