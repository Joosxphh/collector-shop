import { Module } from '@nestjs/common';
import { EmailRelay } from './email-relay.service';

@Module({
  providers: [EmailRelay],
  exports: [EmailRelay],
})
export class EmailsModule {}
