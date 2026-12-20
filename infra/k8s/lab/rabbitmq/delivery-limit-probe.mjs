// Exécuté dans un pod de moderation-service par 04-invalid-message.sh (cas 3) : compare
// basic.nack et basic.reject avec remise en file, et la fermeture du canal sans acquittement,
// sur une file quorum où x-delivery-limit = 2.
// Une ligne JSON par méthode : compteurs vus à chaque livraison, puis sort du message.
import { createRequire } from 'node:module';

// Lu sur l'entrée standard : les modules se résolvent depuis le dossier du service, et amqplib
// est une dépendance de @collector/messaging.
const fromService = createRequire(`${process.cwd()}/`);
const { connect } = createRequire(fromService.resolve('@collector/messaging'))('amqplib');

const MAX_DELIVERIES = 8;
const LIMIT = 2;

async function probe(connection, method) {
  let channel = await connection.createChannel();
  const queue = `col-30.probe.${method}`;
  await channel.assertQueue(queue, {
    durable: true,
    arguments: { 'x-queue-type': 'quorum', 'x-delivery-limit': LIMIT },
  });
  await channel.purgeQueue(queue);
  channel.sendToQueue(queue, Buffer.from('probe'), { persistent: true });
  const deliveries = [];
  let idle = 0;
  while (deliveries.length < MAX_DELIVERIES && idle < 20) {
    const message = await channel.get(queue, { noAck: false });
    if (!message) {
      idle += 1;
      await new Promise((resolve) => setTimeout(resolve, 100));
      continue;
    }
    idle = 0;
    const { 'x-acquired-count': acquired = 0, 'x-delivery-count': delivery = 0 } =
      message.properties.headers ?? {};
    deliveries.push({ acquired, delivery });
    if (method === 'nack') channel.nack(message, false, true);
    else if (method === 'reject') channel.reject(message, true);
    else {
      await channel.close();
      channel = await connection.createChannel();
    }
  }
  const dropped = deliveries.length < MAX_DELIVERIES;
  await channel.deleteQueue(queue);
  await channel.close();
  console.log(
    JSON.stringify({ method, deliveries: deliveries.length, dropped, last: deliveries.at(-1) }),
  );
}

async function main() {
  const connection = await connect(process.env.RABBITMQ_URL);
  await probe(connection, 'nack');
  await probe(connection, 'reject');
  await probe(connection, 'close');
  await connection.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
