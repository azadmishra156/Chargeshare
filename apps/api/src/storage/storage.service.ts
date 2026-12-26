
import {
  Injectable,
  InternalServerErrorException,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';

export interface VerificationDocumentUpload {
  ownerId: string;
  buffer: Buffer;
  contentType: string;
  byteSize: number;
  sha256: string;
  extension: 'pdf' | 'jpg' | 'png';
}

@Injectable()
export class StorageService implements OnModuleDestroy {
  private client: S3Client | null = null;
  private bucket: string | null = null;

  constructor(private readonly config: ConfigService) {}

  private getStorageClient(): {
    client: S3Client;
    bucket: string;
  } {
    if (this.client && this.bucket) {
      return { client: this.client, bucket: this.bucket };
    }

    const endpoint = this.config.getOrThrow<string>(
      'OBJECT_STORAGE_ENDPOINT',
    );
    const region = this.config.getOrThrow<string>(
      'OBJECT_STORAGE_REGION',
    );
    const bucket = this.config.getOrThrow<string>(
      'OBJECT_STORAGE_BUCKET',
    );
    const accessKeyId = this.config.getOrThrow<string>(
      'OBJECT_STORAGE_ACCESS_KEY_ID',
    );
    const secretAccessKey = this.config.getOrThrow<string>(
      'OBJECT_STORAGE_SECRET_ACCESS_KEY',
    );

    let parsedEndpoint: URL;

    try {
      parsedEndpoint = new URL(endpoint);
    } catch {
      throw new InternalServerErrorException(
        'Object storage endpoint is invalid',
      );
    }

    const protocols =
      process.env.NODE_ENV === 'production' ? ['https:'] : ['http:', 'https:'];

    if (
      !protocols.includes(parsedEndpoint.protocol) ||
      !region.trim() ||
      !bucket.trim() ||
      !accessKeyId.trim() ||
      !secretAccessKey.trim()
    ) {
      throw new InternalServerErrorException(
        'Object storage configuration is invalid',
      );
    }

    this.client = new S3Client({
      endpoint: parsedEndpoint.toString().replace(/\/$/, ''),
      region,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
      forcePathStyle: true,
    });

    this.bucket = bucket;

    return { client: this.client, bucket: this.bucket };
  }

  async uploadVerificationDocument(
    input: VerificationDocumentUpload,
  ): Promise<string> {
    const { client, bucket } = this.getStorageClient();

    if (
      !input.ownerId ||
      input.buffer.length !== input.byteSize ||
      input.byteSize <= 0
    ) {
      throw new InternalServerErrorException(
        'Invalid verification document upload',
      );
    }

    const storageKey =
      `host-verification/${input.ownerId}/${randomUUID()}.${input.extension}`;

    let uploaded = false;

    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: storageKey,
          Body: input.buffer,
          ContentType: input.contentType,
          ContentLength: input.byteSize,
          Metadata: {
            sha256: input.sha256,
          },
        }),
      );

      uploaded = true;

      const stored = await client.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: storageKey,
        }),
      );

      const verified =
        stored.ContentLength === input.byteSize &&
        stored.ContentType === input.contentType &&
        stored.Metadata?.sha256 === input.sha256;

      if (!verified) {
        throw new Error('Stored document metadata does not match');
      }

      return storageKey;
    } catch {
      if (uploaded) {
        try {
          await client.send(
            new DeleteObjectCommand({
              Bucket: bucket,
              Key: storageKey,
            }),
          );
        } catch {
          // Preserve the original storage error.
        }
      }

      throw new InternalServerErrorException(
        'Document could not be securely stored. Please try again.',
      );
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    if (
      !storageKey ||
      !storageKey.startsWith('host-verification/') ||
      storageKey.includes('..') ||
      storageKey.startsWith('/')
    ) {
      throw new InternalServerErrorException(
        'Invalid verification document storage key',
      );
    }

    const { client, bucket } = this.getStorageClient();

    await client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: storageKey,
      }),
    );
  }
  onModuleDestroy(): void {
    this.client?.destroy();
    this.client = null;
    this.bucket = null;
  }
}
