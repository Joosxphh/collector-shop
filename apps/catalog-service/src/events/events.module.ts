import { Module } from '@nestjs/common';
import { EVENT_PUBLISHER } from './event-publisher';
import { RabbitMqEventPublisher } from './rabbitmq-event-publisher';

@Module({
  providers: [{ provide: EVENT_PUBLISHER, useFactory: () => new RabbitMqEventPublisher() }],
  exports: [EVENT_PUBLISHER],
})
export class EventsModule {}
