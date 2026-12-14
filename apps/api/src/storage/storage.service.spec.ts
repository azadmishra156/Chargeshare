import { InternalServerErrorException } from '@nestjs/common';
import { S3Client } from '@aws-sdk/client-s3';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { StorageService } from './storage.service.js';

describe('StorageService - deletion security', () => {
  const configValues: Record<string, string> = {
    OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
    OBJECT_STORAGE_REGION: 'us-east-1',
    OBJECT_STORAGE_BUCKET: 'chargeshare-verification-documents',
    OBJECT_STORAGE_ACCESS_KEY_ID: 'test-access-key',
    OBJECT_STORAGE_SECRET_ACCESS_KEY: 'test-secret-key',
  };

  const config = {
    getOrThrow: vi.fn((key: string) => configValues[key]),
  };

  let service: StorageService;
  let sendSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();

    sendSpy = vi
      .spyOn(S3Client.prototype, 'send')
      .mockResolvedValue({} as never);

    service = new StorageService(config as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    service.onModuleDestroy();
    sendSpy.mockRestore();
  });

  it('refuses an unencrypted endpoint in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(
      service.deleteObject('host-verification/profile-123/document-123.pdf'),
    ).rejects.toThrow('configuration is invalid');
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('deletes a valid verification document key', async () => {
    const storageKey =
      'host-verification/profile-123/document-123.pdf';

    await expect(
      service.deleteObject(storageKey),
    ).resolves.toBeUndefined();

    expect(sendSpy).toHaveBeenCalledTimes(1);

    const command = sendSpy.mock.calls[0][0];

    expect(command).toMatchObject({
      input: {
        Bucket: 'chargeshare-verification-documents',
        Key: storageKey,
      },
    });
  });

  it.each([
    '',
    'other-bucket/document.pdf',
    '/host-verification/profile-123/document.pdf',
    'host-verification/../private/document.pdf',
    'host-verification/profile-123/../../private.pdf',
  ])('rejects an invalid storage key: %s', async (storageKey) => {
    await expect(
      service.deleteObject(storageKey),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('does not send a storage request when the key is invalid', async () => {
    await expect(
      service.deleteObject('../private/document.pdf'),
    ).rejects.toThrow('Invalid verification document storage key');

    expect(config.getOrThrow).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
  });
});