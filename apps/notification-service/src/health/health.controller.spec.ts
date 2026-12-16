import { Test } from '@nestjs/testing';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();

    controller = moduleRef.get(HealthController);
  });

  it('renvoie le statut, le nom du service et un horodatage ISO 8601', () => {
    const result = controller.check();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('notification-service');
    expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
  });
});
