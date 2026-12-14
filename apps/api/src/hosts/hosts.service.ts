
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';

import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';

import type {
  CreatePropertyDto,
  UpdatePropertyDto,
  UpsertHostProfileDto,
} from './dto/host.dto.js';

const MAX_DOCUMENT_SIZE = 25_000_000;

const ALLOWED_DOCUMENT_TYPES = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  png: 'image/png',
} as const;

@Injectable()
export class HostsService {
  private readonly logger = new Logger(HostsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  upsertProfile(userId: string, dto: UpsertHostProfileDto) {
    return this.prisma.hostProfile.upsert({
      where: { userId },
      create: {
        userId,
        displayName: dto.displayName?.trim(),
        description: dto.description?.trim(),
      },
      update: {
        displayName: dto.displayName?.trim(),
        description: dto.description?.trim(),
      },
    });
  }

  async getProfile(userId: string) {
    const profile = await this.prisma.hostProfile.findUnique({
      where: { userId },
      include: {
        documents: {
          select: {
            id: true,
            contentType: true,
            byteSize: true,
            sha256: true,
            status: true,
            createdAt: true,
          },
        },
      },
    });

    if (!profile) {
      throw new NotFoundException('Host profile not found');
    }

    return profile;
  }

  createProperty(userId: string, dto: CreatePropertyDto) {
    return this.prisma.hostProperty.create({
      data: {
        hostId: userId,
        name: dto.name.trim(),
        description: dto.description?.trim(),
        accessNotes: dto.accessNotes?.trim(),
        parkingCapacity: dto.parkingCapacity,
      },
    });
  }

  listProperties(userId: string) {
    return this.prisma.hostProperty.findMany({
      where: { hostId: userId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async updateProperty(
    userId: string,
    id: string,
    dto: UpdatePropertyDto,
  ) {
    await this.ownedProperty(userId, id);

    return this.prisma.hostProperty.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        accessNotes: dto.accessNotes?.trim(),
        parkingCapacity: dto.parkingCapacity,
      },
    });
  }

  async addDocument(
    userId: string,
    file: Express.Multer.File | undefined,
  ) {
    if (!file || !Buffer.isBuffer(file.buffer)) {
      throw new BadRequestException(
        'A verification document file is required',
      );
    }

    if (
      file.size <= 0 ||
      file.size > MAX_DOCUMENT_SIZE ||
      file.buffer.length !== file.size
    ) {
      throw new BadRequestException(
        'Document must be between 1 byte and 25 MB',
      );
    }

    // Identify the actual file format using its binary signature.
    // Never trust the filename or client-provided MIME type.
    const detected = await fileTypeFromBuffer(file.buffer);

    if (
      !detected ||
      !(detected.ext in ALLOWED_DOCUMENT_TYPES)
    ) {
      throw new BadRequestException(
        'Only PDF, JPEG and PNG documents are allowed',
      );
    }

    const extension = detected.ext as keyof typeof ALLOWED_DOCUMENT_TYPES;
    const contentType = ALLOWED_DOCUMENT_TYPES[extension];

    const sha256 = createHash('sha256')
      .update(file.buffer)
      .digest('hex');

    const profile = await this.prisma.hostProfile.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!profile) {
      throw new NotFoundException(
        'Create a host profile before adding documents',
      );
    }

    // The server generates the storage key. The authenticated host's
    // profile ID determines the storage namespace.
    const storageKey = await this.storage.uploadVerificationDocument({
      ownerId: profile.id,
      buffer: file.buffer,
      contentType,
      byteSize: file.size,
      sha256,
      extension,
    });

    try {
      const document =
        await this.prisma.hostVerificationDocument.create({
          data: {
            profileId: profile.id,
            storageKey,
            contentType,
            byteSize: file.size,
            sha256,
          },
        });

      // Never expose internal storage keys or profile IDs.
      const {
        storageKey: _storageKey,
        profileId: _profileId,
        ...safeDocument
      } = document;

      return safeDocument;
    } catch (error: unknown) {
      // If the database operation fails, remove the uploaded object
      // so that an unregistered private document is not left behind.
      try {
        await this.storage.deleteObject(storageKey);
      } catch {
        this.logger.error(
          `Failed to clean up an unregistered verification document for profile ${profile.id}`,
        );
      }

      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Verification document metadata already exists',
        );
      }

      throw error;
    }
  }

  private async ownedProperty(hostId: string, id: string) {
    const property = await this.prisma.hostProperty.findFirst({
      where: { id, hostId },
    });

    if (!property) {
      throw new NotFoundException('Property not found');
    }

    return property;
  }
}
