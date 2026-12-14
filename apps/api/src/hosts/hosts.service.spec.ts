
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { HostsService } from './hosts.service.js';

describe('HostsService - verification document security', () => {
  let service: HostsService;

  let prisma: {
    hostProfile: {
      findUnique: ReturnType<typeof vi.fn>;
    };
    hostVerificationDocument: {
      create: ReturnType<typeof vi.fn>;
    };
  };

  let storage: {
    uploadVerificationDocument: ReturnType<typeof vi.fn>;
    deleteObject: ReturnType<typeof vi.fn>;
  };

  const pdfBuffer = Buffer.from(
    '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF',
  );

  const makeFile = (
    buffer: Buffer,
    overrides: Partial<Express.Multer.File> = {},
  ): Express.Multer.File =>
    ({
      fieldname: 'file',
      originalname: 'verification.pdf',
      encoding: '7bit',
      mimetype: 'application/pdf',
      size: buffer.length,
      buffer,
      ...overrides,
    }) as Express.Multer.File;

  beforeEach(() => {
    prisma = {
      hostProfile: {
        findUnique: vi.fn(),
      },
      hostVerificationDocument: {
        create: vi.fn(),
      },
    };

    storage = {
      uploadVerificationDocument: vi.fn(),
      deleteObject: vi.fn(),
    };

    service = new HostsService(
      prisma as never,
      storage as never,
    );
  });

  it('rejects a missing file', async () => {
    await expect(
      service.addDocument('user-1', undefined),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.hostProfile.findUnique).not.toHaveBeenCalled();
    expect(storage.uploadVerificationDocument).not.toHaveBeenCalled();
  });

  it('rejects an empty file', async () => {
    const file = makeFile(Buffer.alloc(0));

    await expect(
      service.addDocument('user-1', file),
    ).rejects.toThrow('Document must be between 1 byte and 25 MB');

    expect(storage.uploadVerificationDocument).not.toHaveBeenCalled();
  });

  it('rejects files exceeding 25 MB', async () => {
    const oversizedBuffer = Buffer.alloc(25_000_001);
    const file = makeFile(oversizedBuffer);

    await expect(
      service.addDocument('user-1', file),
    ).rejects.toThrow('Document must be between 1 byte and 25 MB');

    expect(prisma.hostProfile.findUnique).not.toHaveBeenCalled();
    expect(storage.uploadVerificationDocument).not.toHaveBeenCalled();
  });

  it('rejects a file when the reported size does not match its buffer', async () => {
    const file = makeFile(pdfBuffer, {
      size: pdfBuffer.length + 1,
    });

    await expect(
      service.addDocument('user-1', file),
    ).rejects.toThrow('Document must be between 1 byte and 25 MB');

    expect(storage.uploadVerificationDocument).not.toHaveBeenCalled();
  });

  it('rejects an executable or arbitrary file disguised as a PDF', async () => {
    const executableBuffer = Buffer.from(
      'MZ This is not a PDF document',
    );

    const file = makeFile(executableBuffer, {
      originalname: 'identity.pdf',
      mimetype: 'application/pdf',
    });

    await expect(
      service.addDocument('user-1', file),
    ).rejects.toThrow(
      'Only PDF, JPEG and PNG documents are allowed',
    );

    expect(prisma.hostProfile.findUnique).not.toHaveBeenCalled();
    expect(storage.uploadVerificationDocument).not.toHaveBeenCalled();
  });

  it('rejects uploads when the host profile does not exist', async () => {
    prisma.hostProfile.findUnique.mockResolvedValue(null);

    await expect(
      service.addDocument('user-1', makeFile(pdfBuffer)),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.hostProfile.findUnique).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
      },
      select: {
        id: true,
      },
    });

    expect(storage.uploadVerificationDocument).not.toHaveBeenCalled();
  });

  it('uploads a valid PDF using the authenticated host profile ID', async () => {
    prisma.hostProfile.findUnique.mockResolvedValue({
      id: 'profile-123',
    });

    storage.uploadVerificationDocument.mockResolvedValue(
      'host-verification/profile-123/document.pdf',
    );

    prisma.hostVerificationDocument.create.mockResolvedValue({
      id: 'document-123',
      profileId: 'profile-123',
      storageKey: 'host-verification/profile-123/document.pdf',
      contentType: 'application/pdf',
      byteSize: pdfBuffer.length,
      sha256: expect.any(String),
      status: 'PENDING',
      createdAt: new Date(),
    });

    const result = await service.addDocument(
      'user-1',
      makeFile(pdfBuffer, {
        originalname: 'anything.exe',
        mimetype: 'application/x-msdownload',
      }),
    );

    expect(storage.uploadVerificationDocument).toHaveBeenCalledWith({
      ownerId: 'profile-123',
      buffer: pdfBuffer,
      contentType: 'application/pdf',
      byteSize: pdfBuffer.length,
      sha256: expect.any(String),
      extension: 'pdf',
    });

    expect(prisma.hostVerificationDocument.create).toHaveBeenCalledWith({
      data: {
        profileId: 'profile-123',
        storageKey: 'host-verification/profile-123/document.pdf',
        contentType: 'application/pdf',
        byteSize: pdfBuffer.length,
        sha256: expect.any(String),
      },
    });

    expect(result).not.toHaveProperty('storageKey');
    expect(result).not.toHaveProperty('profileId');
    expect(result.id).toBe('document-123');
  });

  it('does not create database metadata when storage upload fails', async () => {
    prisma.hostProfile.findUnique.mockResolvedValue({
      id: 'profile-123',
    });

    storage.uploadVerificationDocument.mockRejectedValue(
      new Error('Storage unavailable'),
    );

    await expect(
      service.addDocument('user-1', makeFile(pdfBuffer)),
    ).rejects.toThrow('Storage unavailable');

    expect(prisma.hostVerificationDocument.create).not.toHaveBeenCalled();
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it('deletes the uploaded object when database insertion fails', async () => {
    const databaseError = new Error('Database unavailable');

    prisma.hostProfile.findUnique.mockResolvedValue({
      id: 'profile-123',
    });

    storage.uploadVerificationDocument.mockResolvedValue(
      'host-verification/profile-123/document.pdf',
    );

    prisma.hostVerificationDocument.create.mockRejectedValue(
      databaseError,
    );

    await expect(
      service.addDocument('user-1', makeFile(pdfBuffer)),
    ).rejects.toBe(databaseError);

    expect(storage.deleteObject).toHaveBeenCalledWith(
      'host-verification/profile-123/document.pdf',
    );
  });

  it('converts duplicate metadata errors into a conflict and cleans up storage', async () => {
    const duplicateError = Object.assign(
      new Error('Unique constraint failed'),
      {
        code: 'P2002',
      },
    );

    prisma.hostProfile.findUnique.mockResolvedValue({
      id: 'profile-123',
    });

    storage.uploadVerificationDocument.mockResolvedValue(
      'host-verification/profile-123/document.pdf',
    );

    prisma.hostVerificationDocument.create.mockRejectedValue(
      duplicateError,
    );

    await expect(
      service.addDocument('user-1', makeFile(pdfBuffer)),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(storage.deleteObject).toHaveBeenCalledWith(
      'host-verification/profile-123/document.pdf',
    );
  });

  it('preserves the database error if storage cleanup also fails', async () => {
    const databaseError = new Error('Database unavailable');

    prisma.hostProfile.findUnique.mockResolvedValue({
      id: 'profile-123',
    });

    storage.uploadVerificationDocument.mockResolvedValue(
      'host-verification/profile-123/document.pdf',
    );

    prisma.hostVerificationDocument.create.mockRejectedValue(
      databaseError,
    );

    storage.deleteObject.mockRejectedValue(
      new Error('Storage cleanup unavailable'),
    );

    await expect(
      service.addDocument('user-1', makeFile(pdfBuffer)),
    ).rejects.toBe(databaseError);
  });
});
